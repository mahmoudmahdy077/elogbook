import type { SupabaseClient } from '@supabase/supabase-js';
import {
  TENANT_MODULES,
  applyPlatformFeatureFlags,
  defaultTenantModules,
  parsePlatformFeatureFlags,
  type TenantModuleKey,
  type TenantModuleMap,
} from '@/lib/tenant/modules';

/**
 * Platform-wide web module switches (S5-L14).
 *
 * Platform operators can disable any allowlisted optional web module for the
 * whole installation (tenant admins keep their own toggle, but cannot override
 * a platform disable). Writes go through `set_platform_web_feature_flag`, which
 * requires an active platform admin and records a before/after audit row in
 * the same transaction.
 */
export interface PlatformFeatureFlagItem {
  key: TenantModuleKey;
  label: string;
  description: string;
  enabled: boolean;
}

export interface PlatformFeatureFlagUpdate {
  module_key: TenantModuleKey;
  enabled: boolean;
  reason: string;
}

const MODULE_KEYS = new Set<string>(TENANT_MODULES.map((m) => m.key));

export function platformFeatureFlagItems(flags: TenantModuleMap): PlatformFeatureFlagItem[] {
  return TENANT_MODULES.map((module) => ({
    key: module.key,
    label: module.label,
    description: module.description,
    enabled: flags[module.key],
  }));
}

export type PlatformFlagsReadResult =
  | { ok: true; flags: TenantModuleMap }
  | { ok: false; error: string };

export async function readPlatformWebFeatureFlags(
  supabase: Pick<SupabaseClient, 'rpc'>,
): Promise<PlatformFlagsReadResult> {
  try {
    const { data, error } = await supabase.rpc('get_platform_web_feature_flags');
    if (error) return { ok: false, error: 'Could not load platform module switches.' };
    return {
      ok: true,
      flags: applyPlatformFeatureFlags(defaultTenantModules(), parsePlatformFeatureFlags(data)),
    };
  } catch {
    return { ok: false, error: 'Could not load platform module switches.' };
  }
}

export type PlatformFlagValidation =
  | { ok: true; value: PlatformFeatureFlagUpdate }
  | { ok: false; error: string };

export function validatePlatformFeatureFlagUpdate(body: unknown): PlatformFlagValidation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid JSON body' };
  }
  const record = body as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter(
    (k) => k !== 'module_key' && k !== 'enabled' && k !== 'reason',
  );
  if (unknownKeys.length > 0) {
    return { ok: false, error: `disallowed field(s): ${unknownKeys.join(', ')}` };
  }
  const key = record.module_key;
  if (typeof key !== 'string' || !MODULE_KEYS.has(key)) {
    return { ok: false, error: 'unknown module' };
  }
  if (typeof record.enabled !== 'boolean') {
    return { ok: false, error: 'enabled must be true or false' };
  }
  let reason = '';
  if (record.reason !== undefined && record.reason !== null) {
    if (typeof record.reason !== 'string') {
      return { ok: false, error: 'reason must be text' };
    }
    reason = record.reason.trim();
    if (reason.length > 300) {
      return { ok: false, error: 'reason must be 300 characters or fewer' };
    }
  }
  return {
    ok: true,
    value: { module_key: key as TenantModuleKey, enabled: record.enabled, reason },
  };
}
