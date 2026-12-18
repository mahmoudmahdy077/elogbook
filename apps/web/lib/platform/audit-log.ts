import type { SupabaseClient } from '@supabase/supabase-js';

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

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  web_maintenance_update: 'Web maintenance updated',
  web_announcement_save: 'Web announcement saved',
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

export function parseAuditLimit(value: unknown): number {
  if (value === null || value === undefined || value === '') return 25;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(n)) return 25;
  return Math.min(100, Math.max(1, Math.floor(n)));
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

export async function readPlatformAuditLog(
  admin: SupabaseClient,
  options: { limit?: unknown; action?: unknown } = {},
): Promise<{ ok: true; entries: PlatformAuditEntry[] } | { ok: false; error: string }> {
  const limit = parseAuditLimit(options.limit);
  const action = isAuditActionFilter(options.action) ? options.action : null;

  let query = admin
    .from('platform_audit_logs')
    .select(
      'id, actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata, created_at',
    );
  if (action) query = query.eq('action', action);
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return { ok: false, error: error.message };

  const entries: PlatformAuditEntry[] = [];
  for (const row of data ?? []) {
    const parsed = parseAuditLogRow(row);
    if (parsed) entries.push(parsed);
  }
  return { ok: true, entries };
}
