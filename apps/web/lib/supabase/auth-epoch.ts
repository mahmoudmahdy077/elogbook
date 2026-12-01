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
