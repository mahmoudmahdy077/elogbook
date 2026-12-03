import { cache } from 'react';
import { isTokenEpochCurrent } from './auth-epoch';
import { isMfaBypassAllowed } from './mfa-policy';
import { createServerSupabase } from './server';

export type UserRole = 'resident' | 'supervisor' | 'director' | 'institution_admin' | 'admin';

export const MFA_REQUIRED_ROLES: ReadonlyArray<UserRole> = ['director', 'institution_admin', 'admin'];

export function isMfaRequiredForRole(role: UserRole): boolean {
  return MFA_REQUIRED_ROLES.includes(role);
}

export interface AuthResult {
  user: { id: string; email?: string };
  profile: {
    id: string;
    tenant_id: string;
    role: UserRole;
    full_name: string;
    specialty: string | null;
    onboarding_completed: boolean;
  };
  tenant: {
    id: string;
    slug: string;
    name: string;
    tenant_type: string;
    custom_branding: Record<string, unknown> | null;
  };
  subscription: {
    status: string;
    plan_id: string | null;
    current_period_end: string | null;
  } | null;
  aal: 'aal1' | 'aal2';
  mfaRequired: boolean;
  /** A verified TOTP factor exists for this user. */
  mfaEnrolled: boolean;
}

let warnedDisableMfa = false;

export const getAuthContext = cache(async (): Promise<AuthResult> => {
  const supabase = await createServerSupabase();

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    throw new Error('Not authenticated');
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, full_name, specialty, onboarding_completed, auth_epoch, status')
    .eq('user_id', user.id)
    .single();

  if (profileError || !profile) {
    throw new Error(`Profile not found: ${profileError?.message ?? 'unknown error'}`);
  }

  // CORE loop 4: deactivation must block reads too. A status change normally
  // bumps auth_epoch (E2), but accounts deactivated before the epoch existed
  // still present a matching claim, so check the account state explicitly.
  const profileStatus = (profile as { status?: string | null }).status;
  if (profileStatus != null && profileStatus !== 'active') {
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* best effort */ }
    throw new Error('Account is not active');
  }

  // A role, tenant or status change bumps profiles.auth_epoch. A token minted
  // before that change carries the old app_metadata.auth_epoch and is
  // rejected here even though its signature is still valid.
  const { data: { session: epochSession } } = await supabase.auth.getSession();
  if (!isTokenEpochCurrent(epochSession?.access_token, profile)) {
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* best effort */ }
    throw new Error('Session is no longer valid');
  }

  const [tenantResult, subscriptionResult, aalResult] = await Promise.all([
    supabase
      .from('tenants')
      .select('id, slug, name, tenant_type, custom_branding')
      .eq('id', profile.tenant_id)
      .single(),
    supabase
      .from('subscriptions')
      .select('status, plan_id, current_period_end')
      .eq('tenant_id', profile.tenant_id)
      .maybeSingle(),
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);

  if (tenantResult.error || !tenantResult.data) {
    throw new Error(`Tenant not found: ${tenantResult.error?.message ?? 'unknown error'}`);
  }

  const tenant = tenantResult.data;
  const subscription = subscriptionResult.data;
  const role = profile.role as UserRole;
  const aal = (aalResult.data?.currentLevel === 'aal2' ? 'aal2' : 'aal1') as 'aal1' | 'aal2';
  if (isMfaBypassAllowed() && !warnedDisableMfa) {
    warnedDisableMfa = true;
    console.warn('[auth] DISABLE_MFA=true: privileged MFA is bypassed in this non-production environment.');
  }

  const mfaRequired =
    !isMfaBypassAllowed() &&
    isMfaRequiredForRole(role) &&
    aal !== 'aal2';

  // Only privileged users at AAL1 pay for this extra GoTrue call; pages need
  // to send them to enroll (no factor) or verify (factor exists).
  let mfaEnrolled = true;
  if (mfaRequired) {
    try {
      const { data: mfaData } = await supabase.auth.mfa.listFactors();
      mfaEnrolled = (mfaData?.all ?? []).some((f) => f.status === 'verified');
    } catch {
      mfaEnrolled = false;
    }
  }

  return {
    user: { id: user.id, email: user.email },
    profile: {
      id: profile.id,
      tenant_id: profile.tenant_id,
      role,
      full_name: profile.full_name,
      specialty: profile.specialty,
      onboarding_completed: profile.onboarding_completed ?? false,
    },
    tenant: {
      id: tenant.id,
      slug: tenant.slug,
      name: (tenant as { name?: string }).name ?? tenant.slug,
      tenant_type: tenant.tenant_type,
      custom_branding: (tenant as { custom_branding?: Record<string, unknown> | null }).custom_branding ?? null,
    },
    subscription: subscription
      ? { status: subscription.status, plan_id: subscription.plan_id, current_period_end: subscription.current_period_end }
      : null,
    aal,
    // P6.1 MFA enforcement can be disabled per-deployment (DISABLE_MFA=true)
    // for auth servers where GoTrue MFA endpoints are unavailable — otherwise
    // director+ roles are permanently locked out at /mfa/enroll. Production
    // boot rejects this flag (packages/env).
    mfaRequired,
    mfaEnrolled,
  };
});

export function canAccessTenant(auth: AuthResult, requestedTenantSlug: string): boolean {
  // P4.8: global 'admin' no longer has automatic cross-tenant access.
  // Cross-tenant access now requires an explicit expiring grant via the
  // platform_tenant_access table (see migration
  // 20260907000002_platform_authority.sql; the admin_tenants table named
  // here historically never existed — F10). Grants confer the scoped
  // access only, never clinical-record access. For now, the only
  // tenant a profile can access is the one in their JWT.
  // (TODO P6.x: add the join table + admin tenant-switcher UI.)
  return auth.tenant.slug === requestedTenantSlug;
}