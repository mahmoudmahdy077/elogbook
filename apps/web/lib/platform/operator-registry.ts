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
    message.includes('reason must be 300 characters')
  ) {
    return 400;
  }
  return 500;
}
