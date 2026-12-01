import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';
import { deleteAllMfaFactors } from '@/lib/supabase/mfa-admin';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';

/**
 * POST /api/auth/mfa/recovery
 *
 * Consume one recovery code for the signed-in user. The code is single-use,
 * bound to auth.uid() and stored as an HMAC; a valid code bumps the auth epoch
 * (all existing tokens become stale), removes every TOTP factor through
 * GoTrue and signs the current session out, so the user must sign in and
 * re-enroll. It never skips MFA.
 */
export async function POST(request: Request) {
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // A user who lost the authenticator is at AAL1 with no factor; this route is
  // the recovery path, so it checks profile/status/epoch but not AAL2. The
  // code is single-use and binds to auth.uid().
  const epochError = await enforceSessionEpoch(supabase, user, { requireMfa: false });
  if (epochError) return epochError;

  const rl = await checkRateLimit(`mfa-recovery:${user.id}`, 5);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfter);

  let body: { code?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const code = (body.code ?? '').trim();
  if (!/^[0-9a-f]{16,64}$/i.test(code)) {
    return NextResponse.json({ error: 'Invalid recovery code' }, { status: 400 });
  }

  const { data: consumed, error: consumeError } = await supabase.rpc('consume_mfa_recovery_code', {
    p_code: code,
  });
  if (consumeError) {
    console.error('[mfa/recovery] consume failed:', consumeError.message);
    return NextResponse.json({ error: 'Could not verify the recovery code' }, { status: 500 });
  }
  if (consumed !== true) {
    return NextResponse.json({ error: 'Invalid or already used recovery code' }, { status: 400 });
  }

  // The code was accepted and the epoch already bumped. Removing the factor is
  // what forces re-enrollment; a failure here is reported, never swallowed.
  let removed = 0;
  try {
    removed = await deleteAllMfaFactors(user.id);
  } catch (error) {
    console.error('[mfa/recovery] factor removal failed:', error instanceof Error ? error.message : String(error));
    return NextResponse.json(
      { error: 'Recovery code accepted, but the factor could not be removed. Contact your administrator.' },
      { status: 502 },
    );
  }

  const admin = createServiceRoleClient();
  const { data: profile } = await supabase.from('profiles').select('tenant_id').eq('user_id', user.id).maybeSingle();
  if (profile?.tenant_id) {
    await admin.from('audit_logs').insert({
      tenant_id: profile.tenant_id,
      user_id: user.id,
      action: 'mfa_recovery_used',
      resource_type: 'auth.mfa_factors',
      resource_id: null,
      changes: { factors_removed: removed },
    });
  }

  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    /* best effort */
  }

  return NextResponse.json({ success: true, reenroll: true, factors_removed: removed });
}
