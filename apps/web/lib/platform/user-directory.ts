import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Read-only user directory for the /platform console (S1-L6).
 * Service-role client only; callers must already have passed
 * requirePlatformAdmin. Only display fields + the profile id needed by the
 * existing audited MFA-reset route are exposed; auth user ids stay server-side.
 */
export interface PlatformUserItem {
  id: string;
  fullName: string;
  role: string;
  status: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  createdAt: string;
}

export const PLATFORM_USER_LIMIT_DEFAULT = 100;
export const PLATFORM_USER_LIMIT_MAX = 200;

export function parsePlatformUserLimit(value: unknown): number {
  if (value === null || value === undefined || value === '') return PLATFORM_USER_LIMIT_DEFAULT;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(n)) return PLATFORM_USER_LIMIT_DEFAULT;
  return Math.min(PLATFORM_USER_LIMIT_MAX, Math.max(1, Math.floor(n)));
}

interface TenantJoin {
  name?: unknown;
  slug?: unknown;
}

export function parsePlatformUserRow(row: unknown): PlatformUserItem | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id.trim()) return null;
  if (typeof r.tenant_id !== 'string' || !r.tenant_id.trim()) return null;
  if (typeof r.role !== 'string' || !r.role.trim()) return null;

  const tenants = Array.isArray(r.tenants) ? r.tenants[0] : r.tenants;
  const tenant = (tenants && typeof tenants === 'object' ? tenants : {}) as TenantJoin;
  const tenantName = typeof tenant.name === 'string' && tenant.name.trim() ? tenant.name.trim() : 'Unknown tenant';
  const tenantSlug = typeof tenant.slug === 'string' && tenant.slug.trim() ? tenant.slug.trim() : '';
  const fullName = typeof r.full_name === 'string' && r.full_name.trim() ? r.full_name.trim() : 'Unnamed user';
  const status = typeof r.status === 'string' && r.status.trim() ? r.status.trim() : 'active';
  const createdAt =
    typeof r.created_at === 'string' && Number.isFinite(new Date(r.created_at).getTime())
      ? r.created_at
      : '';

  return {
    id: r.id.trim(),
    fullName,
    role: r.role.trim(),
    status,
    tenantId: r.tenant_id.trim(),
    tenantName,
    tenantSlug,
    createdAt,
  };
}

export function filterPlatformUsers(users: PlatformUserItem[], rawQuery: string): PlatformUserItem[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return users;
  return users.filter((user) =>
    [user.fullName, user.role, user.status, user.tenantName, user.tenantSlug]
      .join(' ')
      .toLowerCase()
      .includes(query),
  );
}

export function roleLabel(role: string): string {
  return role.replace(/_/g, ' ');
}

export async function readPlatformUsers(
  admin: SupabaseClient,
  options: { limit?: unknown } = {},
): Promise<{ ok: true; users: PlatformUserItem[] } | { ok: false; error: string }> {
  const limit = parsePlatformUserLimit(options.limit);
  const { data, error } = await admin
    .from('profiles')
    .select('id, tenant_id, role, full_name, status, created_at, tenants(name, slug)')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) return { ok: false, error: error.message };

  const users = ((data ?? []) as unknown[])
    .map(parsePlatformUserRow)
    .filter((u): u is PlatformUserItem => u !== null);
  return { ok: true, users };
}
