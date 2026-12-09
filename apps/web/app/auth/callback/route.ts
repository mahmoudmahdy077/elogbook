import { createServerSupabase } from '@/lib/supabase/server';
import { safeRelativePath } from '@/lib/safe-redirect';
import { isMfaRequiredForRole, type UserRole } from '@/lib/supabase/auth';
import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = safeRelativePath(searchParams.get('next'));

  if (code) {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // An invite is a grant only while it is pending and unexpired. This is
      // the first authenticated request for an invited account, so it is where
      // expiry and one-time use are enforced. A missing RPC (migration not yet
      // applied) must not lock every sign-in out: the auth trigger still
      // refuses expired rows when it binds a profile.
      const { data: inviteState, error: inviteError } = await supabase.rpc('accept_tenant_invite');
      if (inviteError) {
        console.error('[auth] invite acceptance check unavailable:', inviteError.message);
      } else if (inviteState === 'expired' || inviteState === 'reused') {
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch {
          // best effort: the redirect below still denies the app session
        }
        return NextResponse.redirect(`${origin}/login?error=invite_expired`);
      }

      // Password-recovery links land here with type=recovery. They must reach
      // the set-a-new-password form, not a dashboard (there was no such page).
      if (searchParams.get('type') === 'recovery') {
        return NextResponse.redirect(`${origin}/reset-password`);
      }

      if (next !== '/') {
        return NextResponse.redirect(`${origin}${next}`);
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('tenant_id, role')
          .eq('user_id', user.id)
          .single();

        if (profile) {
          if (isMfaRequiredForRole(profile.role as UserRole)) {
            const { data: { session } } = await supabase.auth.getSession();
            if ((session as { aal?: string } | null)?.aal !== 'aal2') {
              try {
                const { data: mfaData } = await supabase.auth.mfa.listFactors();
                const hasVerifiedMfa =
                  mfaData?.all?.some((f) => f.status === 'verified') ?? false;
                if (hasVerifiedMfa) {
                  return NextResponse.redirect(`${origin}/mfa/verify`);
                }
              } catch {
                // MFA API not available
              }
            }
          }

          const { data: tenant } = await supabase
            .from('tenants')
            .select('slug')
            .eq('id', profile.tenant_id)
            .single();
          const slug = tenant?.slug ?? 'default';
          return NextResponse.redirect(`${origin}/${slug}/dashboard`);
        }
      }

      return NextResponse.redirect(`${origin}/dashboard`);
    }
  }
  return NextResponse.redirect(`${origin}/login?error=auth_failed`);
}
