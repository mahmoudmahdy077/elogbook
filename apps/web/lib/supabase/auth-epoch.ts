/**
 * Auth epoch comparison for session revocation.
 *
 * profiles.auth_epoch is bumped whenever a user's role, tenant or status
 * changes (and by password/factor reset paths in later slices). The current
 * value is mirrored into auth.users.raw_app_meta_data.auth_epoch, so a JWT
 * minted before the change carries the old value in app_metadata.auth_epoch.
 *
 * A missing claim is epoch 0: tokens issued before the migration keep working
 * until the first real bump, which is exactly the desired migration safety.
 * A future epoch (profile restored from an older backup) is also rejected.
 */

type WithAppMetadata = { app_metadata?: Record<string, unknown> | null };
type WithEpoch = { auth_epoch?: number | string | null };

export function tokenAuthEpoch(user: WithAppMetadata): number {
  const raw = user.app_metadata?.auth_epoch;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function profileAuthEpoch(profile: WithEpoch): number {
  const raw = profile.auth_epoch;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function isSessionEpochCurrent(user: WithAppMetadata, profile: WithEpoch): boolean {
  return tokenAuthEpoch(user) === profileAuthEpoch(profile);
}

/**
 * Read the epoch from the access-token payload, not from getUser().
 *
 * supabase.auth.getUser() returns the *current* user record from GoTrue, so
 * its app_metadata already contains the latest epoch after a bump. The token
 * itself carries the value it was minted with; that is the value to compare.
 * The token was already validated by getUser(), so decoding without verifying
 * the signature here is only reading a claim from an authenticated token.
 */
export function jwtAuthEpoch(accessToken: string | undefined | null): number {
  if (!accessToken) return 0;
  const part = accessToken.split('.')[1];
  if (!part) return 0;
  try {
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as {
      app_metadata?: { auth_epoch?: number | string };
    };
    return tokenAuthEpoch({ app_metadata: payload.app_metadata ?? {} });
  } catch {
    return 0;
  }
}

export function isTokenEpochCurrent(
  accessToken: string | undefined | null,
  profile: WithEpoch,
): boolean {
  return jwtAuthEpoch(accessToken) === profileAuthEpoch(profile);
}
