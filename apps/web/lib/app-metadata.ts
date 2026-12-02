/**
 * JWT app_metadata merge.
 *
 * GoTrue's admin `updateUserById({ app_metadata })` replaces the whole object,
 * so anything written with a partial object is lost: `tenant_id` (RLS and the
 * edge-function tenant), `auth_epoch` (session revocation) and the provider
 * fields. Every admin write that changes one key must merge into the current
 * value.
 */

export type AppMetadata = Record<string, unknown>;

export function mergeAppMetadata(
  current: AppMetadata | null | undefined,
  patch: AppMetadata,
): AppMetadata {
  return { ...(current ?? {}), ...patch };
}
