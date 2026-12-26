import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeAuditDateRange } from '@/lib/audit/export-range';

export { normalizeAuditDateRange };

/**
 * Read-only view of platform_audit_logs for the /platform console.
 * The table has RLS enabled with no policies (writes happen only inside
 * SECURITY DEFINER platform RPCs); callers must have already passed
 * requirePlatformAdmin before using these helpers with the service client.
 */
export interface PlatformAuditEntry {
  id: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  beforeState: unknown;
  afterState: unknown;
  metadata: unknown;
  createdAt: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION_RE = /^[a-z0-9_.:-]{1,80}$/;
const RESOURCE_TYPE_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  web_maintenance_update: 'Web maintenance updated',
  web_announcement_save: 'Web announcement saved',
  tenant_created: 'Tenant created',
  tenant_status_change: 'Tenant status changed',
  platform_operator_grant: 'Platform operator granted',
  platform_operator_status: 'Platform operator status changed',
  platform_mobile_config_update: 'Mobile config updated',
  platform_web_feature_flag_update: 'Web module switch updated',
  subscription_plan_create: 'Subscription plan created',
  subscription_plan_update: 'Subscription plan updated',
  subscription_plan_delete: 'Subscription plan deleted',
  platform_page_create: 'Platform page created',
  platform_page_update: 'Platform page updated',
  platform_page_publish: 'Platform page published',
  mfa_factor_reset: 'MFA factors reset',
  tenant_page_create: 'Tenant page created',
  tenant_page_revision_create: 'Tenant page draft saved',
  site_page_publish: 'Site page published',
};

export function actionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action.replace(/[_:]/g, ' ');
}

export function shortActor(actorId: string): string {
  return actorId.slice(0, 8);
}

export function isAuditActionFilter(value: unknown): value is string {
  return typeof value === 'string' && ACTION_RE.test(value);
}

export function isAuditResourceFilter(value: unknown): value is string {
  return typeof value === 'string' && RESOURCE_TYPE_RE.test(value);
}

export function isAuditActorFilter(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export const AUDIT_DATE_PRESETS = [
  { id: 'last7', label: 'Last 7 days', days: 7 },
  { id: 'last30', label: 'Last 30 days', days: 30 },
] as const;

export type AuditDatePreset = (typeof AUDIT_DATE_PRESETS)[number]['id'];

const PRESET_DAYS: Record<AuditDatePreset, number> = { last7: 7, last30: 30 };

/**
 * UTC date-only range (YYYY-MM-DD) for a quick audit date preset, inclusive of
 * today. Matches the existing from/to date semantics: the API expands each
 * YYYY-MM-DD to a UTC day boundary.
 */
export function auditPresetDateRange(
  preset: AuditDatePreset,
  now: Date = new Date(),
): { from: string; to: string } {
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError('auditPresetDateRange requires a valid Date.');
  }
  const days = PRESET_DAYS[preset];
  const toDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const fromDate = new Date(toDate.getTime());
  fromDate.setUTCDate(toDate.getUTCDate() - (days - 1));
  return {
    from: fromDate.toISOString().slice(0, 10),
    to: toDate.toISOString().slice(0, 10),
  };
}

export const MAX_AUDIT_PAGE = 1000;

/**
 * URL for the read-only CSV export of the platform audit trail. Carries the
 * applied action/date filters so the download matches the filtered view.
 */
export function platformAuditExportHref(filters: {
  action?: string | null;
  resourceType?: string | null;
  actorId?: string | null;
  from?: string | null;
  to?: string | null;
}): string {
  const params = new URLSearchParams();
  if (filters.action) params.set('action', filters.action);
  if (filters.resourceType) params.set('resource_type', filters.resourceType);
  if (filters.actorId) params.set('actor_user_id', filters.actorId);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  const query = params.toString();
  return `/api/platform/audit-logs/export${query ? `?${query}` : ''}`;
}

export function parseAuditLimit(value: unknown): number {
  if (value === null || value === undefined || value === '') return 25;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(n)) return 25;
  return Math.min(100, Math.max(1, Math.floor(n)));
}

/** Clamp an untrusted page parameter to a positive bounded page number. */
export function parseAuditPage(value: unknown): number {
  if (value === null || value === undefined || value === '') return 1;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return 1;
  return Math.min(MAX_AUDIT_PAGE, n);
}

/**
 * Inclusive Supabase `.range(from, to)` bounds for one page of audit entries.
 * Spans one extra row so the reader can report whether a next page exists.
 */
export function auditPageRange(
  limit: number,
  page: number,
): { from: number; to: number; safeLimit: number; safePage: number } {
  const safeLimit = parseAuditLimit(limit);
  const safePage = parseAuditPage(page);
  const from = (safePage - 1) * safeLimit;
  return { from, to: from + safeLimit, safeLimit, safePage };
}

function isSafeDisplayObject(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value !== 'object') return false;
  try {
    const json = JSON.stringify(value);
    return json !== undefined && json.length <= 20_000;
  } catch {
    return false;
  }
}

export function parseAuditLogRow(row: unknown): PlatformAuditEntry | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== 'string' || !UUID_RE.test(r.id)) return null;
  if (typeof r.actor_user_id !== 'string' || !UUID_RE.test(r.actor_user_id)) return null;
  if (typeof r.action !== 'string' || !r.action.trim()) return null;
  if (typeof r.resource_type !== 'string' || !r.resource_type.trim()) return null;
  if (typeof r.created_at !== 'string' || !Number.isFinite(new Date(r.created_at).getTime())) {
    return null;
  }
  const before = isSafeDisplayObject(r.before_state) ? (r.before_state ?? null) : undefined;
  const after = isSafeDisplayObject(r.after_state) ? (r.after_state ?? null) : undefined;
  const metadata = isSafeDisplayObject(r.metadata) ? (r.metadata ?? null) : undefined;
  if (before === undefined || after === undefined || metadata === undefined) return null;
  return {
    id: r.id,
    actorId: r.actor_user_id,
    action: r.action.trim(),
    resourceType: r.resource_type.trim(),
    resourceId: typeof r.resource_id === 'string' && r.resource_id ? r.resource_id : null,
    beforeState: before,
    afterState: after,
    metadata,
    createdAt: r.created_at,
  };
}

function isUsableIsoBound(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export async function readPlatformAuditLog(
  admin: SupabaseClient,
  options: {
    limit?: unknown;
    action?: unknown;
    resourceType?: unknown;
    actorId?: unknown;
    page?: unknown;
    fromIso?: string | null;
    toIso?: string | null;
  } = {},
): Promise<
  | { ok: true; entries: PlatformAuditEntry[]; page: number; hasNext: boolean }
  | { ok: false; error: string }
> {
  const action = isAuditActionFilter(options.action) ? options.action : null;
  const resourceType = isAuditResourceFilter(options.resourceType) ? options.resourceType : null;
  const actorId = isAuditActorFilter(options.actorId) ? options.actorId : null;
  const fromIso = isUsableIsoBound(options.fromIso) ? options.fromIso : null;
  const toIso = isUsableIsoBound(options.toIso) ? options.toIso : null;
  const { from, to, safeLimit, safePage } = auditPageRange(
    parseAuditLimit(options.limit),
    parseAuditPage(options.page),
  );

  let query = admin
    .from('platform_audit_logs')
    .select(
      'id, actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata, created_at',
    );
  if (action) query = query.eq('action', action);
  if (resourceType) query = query.eq('resource_type', resourceType);
  if (actorId) query = query.eq('actor_user_id', actorId);
  if (fromIso) query = query.gte('created_at', fromIso);
  if (toIso) query = query.lte('created_at', toIso);
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, to);
  if (error) return { ok: false, error: error.message };

  const fetched = Array.isArray(data) ? data : [];
  const hasNext = fetched.length > safeLimit;
  const entries: PlatformAuditEntry[] = [];
  for (const row of fetched.slice(0, safeLimit)) {
    const parsed = parseAuditLogRow(row);
    if (parsed) entries.push(parsed);
  }
  return { ok: true, entries, page: safePage, hasNext };
}

/**
 * Resolve audit actor ids to profile display names for the /platform console.
 * Best effort: failures return an empty map and the UI falls back to short ids.
 */
export async function resolvePlatformAuditActorNames(
  admin: SupabaseClient,
  actorIds: string[],
): Promise<Record<string, string>> {
  const ids = Array.from(new Set(actorIds.filter(isAuditActorFilter))).slice(0, 100);
  if (ids.length === 0) return {};
  const { data, error } = await admin
    .from('profiles')
    .select('user_id, full_name')
    .in('user_id', ids);
  if (error) return {};
  const names: Record<string, string> = {};
  for (const row of (data ?? []) as Array<{ user_id?: unknown; full_name?: unknown }>) {
    if (
      typeof row.user_id === 'string' &&
      typeof row.full_name === 'string' &&
      row.full_name.trim()
    ) {
      names[row.user_id] = row.full_name.trim();
    }
  }
  return names;
}
