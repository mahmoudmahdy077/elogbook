/**
 * Page sizes allowed on the tenant audit trail.
 *
 * The value comes from the URL as `per_page`; anything unknown falls back to
 * the default 20 so a hand-edited link can never ask for an unbounded query.
 */

export const AUDIT_PAGE_SIZE_OPTIONS = [20, 50, 100] as const;
export const DEFAULT_AUDIT_PAGE_SIZE = 20;

export type AuditPageSize = (typeof AUDIT_PAGE_SIZE_OPTIONS)[number];

export function parseAuditPageSize(value: string | null | undefined): AuditPageSize {
  const parsed = Number(value);
  if ((AUDIT_PAGE_SIZE_OPTIONS as readonly number[]).includes(parsed)) {
    return parsed as AuditPageSize;
  }
  return DEFAULT_AUDIT_PAGE_SIZE;
}
