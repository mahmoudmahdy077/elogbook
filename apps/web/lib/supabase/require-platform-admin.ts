import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { isTokenEpochCurrent } from './auth-epoch';
import { isMfaBypassAllowed } from './mfa-policy';

/**
 * Platform operator guard (T17).
 *
 * Authority comes ONLY from the `platform_admins` registry — a tenant
 * `admin`/`institution_admin` label confers no host permission. Checks,
 * in order: live session, active home profile (any tenant), active
 * registry row (via service-role; RLS denies direct reads), AAL2 with an
 * enrolled factor (fail closed; DISABLE_MFA=true bypasses in non-production
 * only, mirroring the shared mfa-policy used by auth.ts).
 *
 * Server-side only: imports the service-role client. Never import from
 * client components or the mobile app.
 */
export async function requirePlatformAdmin(supabase: SupabaseClient) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false as const, error: 'Unauthorized', status: 401 as const };
  }

  const { data: profile } = await supabase
    .from('profiles') // tenant-scope-exempt: user-scoped lookup by user_id (1:1), not tenant list — owner=human expiry=2026-12-31
    .select('id, tenant_id, status, auth_epoch')
    .eq('user_id', user.id)
    .single();

  if (!profile || (profile as { status?: string | null }).status !== 'active') {
    return { ok: false as const, error: 'Account is not active', status: 403 as const };
  }

  // Platform authority is the registry, but the session still has to be the
  // one that was current when the operator signed in (password change, role
  // or status bump invalidates it).
  const {
    data: { session: platformSession },
  } = await supabase.auth.getSession();
  if (!isTokenEpochCurrent(platformSession?.access_token, profile as { auth_epoch?: number | null })) {
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* best effort */ }
    return { ok: false as const, error: 'Session is no longer valid', status: 401 as const };
  }

  const adminClient = createServiceRoleClient();
  const { data: operator } = await adminClient
    .from('platform_admins')
    .select('user_id, status')
    .eq('user_id', user.id)
    .maybeSingle();

  if (!operator || (operator as { status?: string | null }).status !== 'active') {
    return { ok: false as const, error: 'Platform access required', status: 403 as const };
  }

  if (!isMfaBypassAllowed()) {
    let aal = 'aal1';
    try {
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      aal = aalData?.currentLevel ?? 'aal1';
    } catch {
      aal = 'aal1';
    }
    let verifiedFactors = false;
    try {
      const { data: mfaData } = await supabase.auth.mfa.listFactors();
      verifiedFactors = mfaData?.all?.some((f) => f.status === 'verified') ?? false;
    } catch {
      // MFA service unavailable: fail closed below (no factors proven).
      verifiedFactors = false;
    }
    if (!verifiedFactors) {
      return { ok: false as const, error: 'MFA enrollment required for platform access', status: 403 as const };
    }
    if (aal !== 'aal2') {
      return { ok: false as const, error: 'Re-authentication with MFA required', status: 403 as const };
    }
  }

  return { ok: true as const, operator, user, profile };
}
