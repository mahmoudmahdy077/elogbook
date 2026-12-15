/**
 * Invite window policy (E2 loop 6).
 *
 * An invitation is a time-bounded grant. The default is 7 days; the operator
 * can narrow or widen it with INVITE_TTL_DAYS, clamped to 1–30 days so a typo
 * cannot create a permanent grant or an invite that dies before delivery.
 * The database carries the same 7-day default on tenant_invites.expires_at, so
 * a row written by any other path is still bounded.
 */
export const DEFAULT_INVITE_TTL_DAYS = 7;
export const MIN_INVITE_TTL_DAYS = 1;
export const MAX_INVITE_TTL_DAYS = 30;

export function inviteTtlDays(
  source: Record<string, string | undefined> = process.env,
): number {
  const raw = Number.parseInt(source.INVITE_TTL_DAYS ?? '', 10);
  if (!Number.isFinite(raw)) return DEFAULT_INVITE_TTL_DAYS;
  return Math.min(Math.max(raw, MIN_INVITE_TTL_DAYS), MAX_INVITE_TTL_DAYS);
}

export function inviteExpiresAt(
  now: Date = new Date(),
  ttlDays: number = inviteTtlDays(),
): Date {
  return new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);
}

export type InviteState = 'valid' | 'expired' | 'used';

export interface InviteLike {
  status: string;
  expires_at?: string | Date | null;
}

/**
 * Pure evaluation for display and tests; the database function is the
 * authority at acceptance time.
 */
export function evaluateInvite(
  invite: InviteLike,
  now: Date = new Date(),
): InviteState {
  if (invite.status === 'accepted') return 'used';
  if (invite.status === 'expired') return 'expired';
  const expiresAt = invite.expires_at ? new Date(invite.expires_at) : null;
  if (!expiresAt || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
    return 'expired';
  }
  return 'valid';
}
