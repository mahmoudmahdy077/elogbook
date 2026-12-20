/**
 * Filters shared by the audit trail page and its CSV export.
 *
 * The page lets directors narrow the audit trail by action, table, user and
 * the "suspicious activity" view. The export endpoint must apply the same
 * filters so "Export CSV" downloads what the admin is looking at instead of
 * silently exporting every event in the date range.
 */

export const SUSPICIOUS_AUDIT_ACTIONS = [
  'login_failed',
  'role_change',
  'cross_tenant_access',
  'bulk_export',
  'audit_export',
  'sso_start',
] as const;

const FILTER_TOKEN_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuditExportFilters {
  actionType: string | null;
  resourceType: string | null;
  userId: string | null;
  view: 'suspicious' | null;
}

export type AuditExportFiltersResult =
  | { ok: true; filters: AuditExportFilters }
  | { ok: false; error: string };

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function parseAuditExportFilters(params: {
  get(name: string): string | null;
}): AuditExportFiltersResult {
  const actionType = clean(params.get('action_type'));
  const resourceType = clean(params.get('resource_type'));
  const userId = clean(params.get('user_id'));
  const view = clean(params.get('view'));

  if (actionType && !FILTER_TOKEN_RE.test(actionType)) {
    return { ok: false, error: 'action_type must be a valid audit action.' };
  }
  if (resourceType && !FILTER_TOKEN_RE.test(resourceType)) {
    return { ok: false, error: 'resource_type must be a valid resource type.' };
  }
  if (userId && !UUID_RE.test(userId)) {
    return { ok: false, error: 'user_id must be a valid UUID.' };
  }
  if (view && view !== 'suspicious') {
    return { ok: false, error: 'view must be "suspicious" when supplied.' };
  }

  return {
    ok: true,
    filters: {
      actionType,
      resourceType,
      userId,
      view: view === 'suspicious' ? 'suspicious' : null,
    },
  };
}
