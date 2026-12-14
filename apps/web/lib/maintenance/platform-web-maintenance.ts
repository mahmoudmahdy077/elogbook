import type { SupabaseClient } from '@supabase/supabase-js';
import {
  parseWebMaintenanceState,
  type WebMaintenanceMode,
  type WebMaintenanceState,
} from './web-maintenance';

export interface PlatformWebMaintenanceRecord {
  state: WebMaintenanceState;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type ReadWebMaintenanceResult =
  | { ok: true; record: PlatformWebMaintenanceRecord }
  | { ok: false; error: string };

export async function readPlatformWebMaintenance(
  admin: SupabaseClient,
): Promise<ReadWebMaintenanceResult> {
  const { data, error } = await admin
    .from('platform_web_maintenance')
    .select('mode, message, expires_at, revision, updated_at, updated_by')
    .eq('id', true)
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  const row = (data ?? null) as Record<string, unknown> | null;
  return {
    ok: true,
    record: {
      state: parseWebMaintenanceState(row),
      updatedAt: typeof row?.updated_at === 'string' ? row.updated_at : null,
      updatedBy: typeof row?.updated_by === 'string' ? row.updated_by : null,
    },
  };
}

export interface SetWebMaintenanceInput {
  mode: WebMaintenanceMode;
  message: string | null;
  expiresAt: string | null;
  actorId: string;
}

export type SetWebMaintenanceResult =
  | { ok: true; state: WebMaintenanceState }
  | { ok: false; error: string };

/**
 * Apply a maintenance change through the `set_platform_web_maintenance` RPC.
 * The database function updates the singleton, appends a revision, and writes
 * the platform_audit_logs row in one transaction: if the audit insert fails
 * the whole change rolls back (fail closed).
 */
export async function setPlatformWebMaintenance(
  admin: SupabaseClient,
  input: SetWebMaintenanceInput,
): Promise<SetWebMaintenanceResult> {
  const { data, error } = await admin.rpc('set_platform_web_maintenance', {
    p_mode: input.mode,
    p_message: input.message,
    p_expires_at: input.expiresAt,
    p_actor: input.actorId,
  });
  if (error) return { ok: false, error: error.message };
  if (!data || typeof data !== 'object') {
    return { ok: false, error: 'Maintenance update returned no state' };
  }
  return { ok: true, state: parseWebMaintenanceState(data) };
}
