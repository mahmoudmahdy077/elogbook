import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isTokenEpochCurrent } from './auth-epoch';

/**
 * Shared session guard for cookie-authenticated API routes.
 *
 * `supabase.auth.getUser()` validates the signature and expiry but returns the
 * *current* user row, so a token minted before a role/tenant/status change
 * still looks fresh. This guard adds the three checks every route needs:
 *
 *   1. the profile row exists (a deleted member's token is rejected),
 *   2. the account status is active,
 *   3. the access-token payload's auth_epoch matches profiles.auth_epoch.
 *
 * On a stale session the local cookies are cleared and the route answers 401.
 * Call it right after a route has resolved `user`.
 */
export interface SessionGuardOptions {
  /**
   * Require AAL2 for privileged roles. The MFA recovery route passes false:
   * a user who lost their authenticator is at AAL1 by definition, and the code
   * itself is the second factor. Everything else (profile, status, epoch,
   * CSRF, rate limit, single-use consume) still applies.
   */
  requireMfa?: boolean;
}

export async function enforceSessionEpoch(
  supabase: SupabaseClient,
  user: { id: string },
  { requireMfa = true }: SessionGuardOptions = {},
): Promise<NextResponse | null> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, status, auth_epoch')
    .eq('user_id', user.id)
    .single();

  if (!profile) {
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      /* cookie clear is best effort */
    }
    return NextResponse.json({ error: 'Profile not found' }, { status: 403 });
  }

  // The column defaults to 'active' but is nullable; absence is treated as
  // active here (the admin guard fails closed for its higher-privilege paths).
  const status = (profile as { status?: string | null }).status;
  if (status != null && status !== 'active') {
    return NextResponse.json({ error: 'Account is not active' }, { status: 403 });
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!isTokenEpochCurrent(session?.access_token, profile)) {
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      /* cookie clear is best effort */
    }
    return NextResponse.json({ error: 'Session is no longer valid' }, { status: 401 });
  }

  // Privileged roles must be at AAL2 before using any guarded API. At AAL1
  // the answer distinguishes "enroll a factor" from "verify the factor" so
  // the client can route correctly.
  const role = (profile as { role?: string }).role;
  let aal = 'aal1';
  try {
    const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    aal = aalData?.currentLevel ?? 'aal1';
  } catch {
    // Fail closed: an auth-service error must not let a privileged AAL1 token
    // through. Middleware and the platform guard default to aal1 as well.
    aal = 'aal1';
  }
  if (
    requireMfa &&
    ['director', 'institution_admin', 'admin'].includes(role ?? '') &&
    aal !== 'aal2'
  ) {
    let hasFactor = false;
    try {
      const { data } = await supabase.auth.mfa.listFactors();
      hasFactor = (data?.all ?? []).some((f) => f.status === 'verified');
    } catch {
      /* treat as no factor: enrollment is the safe route */
    }
    return NextResponse.json(
      {
        error: hasFactor ? 'MFA verification required' : 'MFA enrollment required',
        code: hasFactor ? 'mfa_required' : 'mfa_enrollment_required',
      },
      { status: 403 },
    );
  }

  return null;
}
