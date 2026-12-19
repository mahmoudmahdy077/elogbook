import type { SupabaseClient } from '@supabase/supabase-js';

export type PlatformOperatorStatus = 'active' | 'suspended' | 'revoked';

export interface PlatformOperatorItem {
  user_id: string;
  display_name: string;
  role: string | null;
  status: PlatformOperatorStatus;
  reason: string | null;
  granted_by: string | null;
  created_at: string;
  updated_at: string;
}

export const PLATFORM_OPERATOR_STATUSES: readonly PlatformOperatorStatus[] = [
  'active',
  'suspended',
  'revoked',
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function normalizeOperatorReason(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length > 300) return { ok: false };
  return { ok: true, value: trimmed || null };
}

export function isPlatformOperatorStatus(value: unknown): value is PlatformOperatorStatus {
  return typeof value === 'string' && (PLATFORM_OPERATOR_STATUSES as readonly string[]).includes(value);
}

interface AdminRow {
  user_id: string;
  status: PlatformOperatorStatus;
  reason: string | null;
  granted_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Read the platform-operator registry with display names from profiles for the
 * /platform console. Service-role client only (RLS on platform_admins denies
 * direct reads); callers must already have passed requirePlatformAdmin.
 */
export async function readPlatformOperators(
  admin: SupabaseClient,
): Promise<{ ok: true; operators: PlatformOperatorItem[] } | { ok: false; error: string }> {
  const { data, error } = await admin
    .from('platform_admins')
    .select('user_id, status, reason, granted_by, created_at, updated_at')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) return { ok: false, error: error.message };

  const rows = (data ?? []) as AdminRow[];
  const ids = rows.map((row) => row.user_id);
  const profileMap = new Map<string, { full_name: string | null; role: string | null }>();

  if (ids.length > 0) {
    const { data: profiles } = await admin
      .from('profiles')
      .select('user_id, full_name, role')
      .in('user_id', ids);
    for (const p of (profiles ?? []) as { user_id: string; full_name: string | null; role: string | null }[]) {
      profileMap.set(p.user_id, { full_name: p.full_name, role: p.role });
    }
  }

  return {
    ok: true,
    operators: rows.map((row) => ({
      user_id: row.user_id,
      display_name: profileMap.get(row.user_id)?.full_name || 'Unnamed user',
      role: profileMap.get(row.user_id)?.role ?? null,
      status: row.status,
      reason: row.reason,
      granted_by: row.granted_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
    })),
  };
}

export function rpcErrorMessage(error: { message?: string } | null | undefined): string {
  return error?.message ?? 'Could not update platform operators';
}

export function rpcErrorStatus(message: string): number {
  if (message.includes('active platform administrator required')) return 403;
  if (message.includes('last active platform administrator')) return 409;
  if (
    message.includes('target user has no profile') ||
    message.includes('platform administrator not found')
  ) {
    return 404;
  }
  if (
    message.includes('user_id is required') ||
    message.includes('status must be one of') ||
    message.includes('reason must be 300 characters') ||
    message.includes('a valid email is required')
  ) {
    return 400;
  }
  return 500;
}

export interface PlatformUserLookup {
  user_id: string;
  email: string | null;
  has_profile: boolean;
  full_name: string | null;
  role: string | null;
  status: string | null;
  tenant_name: string | null;
  tenant_slug: string | null;
}

/**
 * Validate and normalise the exact email used for operator lookup. Matches the
 * server-side RPC validation (trim, lowercase, basic shape, max 320 chars) so
 * the console can fail before a round trip.
 */
export function normalizeOperatorEmail(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    return { ok: false, error: 'Enter the email address of the user to look up' };
  }
  if (typeof value !== 'string') {
    return { ok: false, error: 'Enter a valid email address' };
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized.length === 0 ||
    normalized.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
  ) {
    return { ok: false, error: 'Enter a valid email address' };
  }
  return { ok: true, value: normalized };
}

/** Parse the JSON returned by lookup_platform_user_by_email without trusting it. */
export function parsePlatformUserLookup(data: unknown): PlatformUserLookup | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const row = data as Record<string, unknown>;
  if (!isUuid(row.user_id)) return null;
  const text = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : null;
  return {
    user_id: row.user_id,
    email: text(row.email),
    has_profile: row.has_profile === true,
    full_name: text(row.full_name),
    role: text(row.role),
    status: text(row.status),
    tenant_name: text(row.tenant_name),
    tenant_slug: text(row.tenant_slug),
  };
}
