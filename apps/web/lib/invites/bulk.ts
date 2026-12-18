import { isEmailAddress, normalizeEmailAddress } from '@/lib/email-address';

/**
 * Roles an institution admin can invite directly. director+ profiles require a
 * verified MFA factor before they can exist (trg_enforce_mfa), so directors
 * and institution admins are promoted after enrolment instead.
 */
export const INVITABLE_ROLES = [
  { value: 'resident', label: 'Resident' },
  { value: 'supervisor', label: 'Supervisor' },
] as const;

export type InvitableRole = (typeof INVITABLE_ROLES)[number]['value'];

export const INVITE_ROLE_HINT =
  'Directors and institution admins are added by promoting a supervisor after they enrol MFA.';

export const MAX_BULK_INVITES = 200;

/**
 * Addresses per bulk request. One request per chunk consumes one rate-limit
 * token, so 200 addresses stay inside the invite limiter even in the
 * single-instance 5-requests/minute credential budget.
 */
export const BULK_INVITE_CHUNK_SIZE = 50;

export interface ParsedBulkEmails {
  valid: string[];
  invalid: string[];
  duplicates: number;
  overflow: number;
}

/**
 * Parse a pasted list of addresses into normalized, de-duplicated, valid
 * emails. Never throws; returns what was skipped so the UI can be honest about
 * what will and will not be sent.
 */
export function parseBulkInviteEmails(
  input: string,
  max: number = MAX_BULK_INVITES,
): ParsedBulkEmails {
  const tokens = input
    .split(/[\n,;]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  let duplicates = 0;
  let overflow = 0;

  for (const raw of tokens) {
    const email = normalizeEmailAddress(raw);
    if (!isEmailAddress(email)) {
      invalid.push(raw);
      continue;
    }
    if (seen.has(email)) {
      duplicates += 1;
      continue;
    }
    seen.add(email);
    if (valid.length >= max) {
      overflow += 1;
      continue;
    }
    valid.push(email);
  }

  return { valid, invalid, duplicates, overflow };
}

export interface BulkInviteFailure {
  email: string;
  error: string;
}

export interface BulkInviteSummary {
  invited: string[];
  failed: BulkInviteFailure[];
}

export function summarizeBulkInvites(
  results: BulkInviteSummary,
): string {
  const parts = [`Invited ${results.invited.length} of ${results.invited.length + results.failed.length} users`];
  if (results.failed.length > 0) {
    parts.push(`${results.failed.length} failed`);
  }
  return parts.join(', ');
}
