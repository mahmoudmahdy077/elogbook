import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Tenant admin web module toggles (S1-L10).
 *
 * Stored in the existing `tenant_settings.features.web_modules` JSON object so
 * unrelated feature flags survive a save. Only allowlisted modules can be
 * changed, and absence/malformed values mean "enabled" so a missing row never
 * hides core functionality by accident.
 */
export const TENANT_MODULES = [
  {
    key: 'reflections',
    label: 'Reflections',
    description: 'Resident reflection journal',
    path: '/reflections',
  },
  {
    key: 'milestones',
    label: 'Milestones',
    description: 'Milestone assessment matrix',
    path: '/milestones',
  },
  {
    key: 'benchmarks',
    label: 'Benchmarks',
    description: 'Peer benchmarking dashboard',
    path: '/benchmarks',
  },
  {
    key: 'compliance',
    label: 'Compliance',
    description: 'Compliance and PHI reports',
    path: '/compliance',
  },
  {
    key: 'duty_hours',
    label: 'Duty Hours',
    description: 'Resident duty hours log',
    path: '/resident/duty-hours',
  },
] as const;

export type TenantModuleKey = (typeof TENANT_MODULES)[number]['key'];
export type TenantModuleMap = Record<TenantModuleKey, boolean>;

const MODULE_KEYS = new Set<string>(TENANT_MODULES.map((m) => m.key));

export function defaultTenantModules(): TenantModuleMap {
  return TENANT_MODULES.reduce((acc, module) => {
    acc[module.key] = true;
    return acc;
  }, {} as TenantModuleMap);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Only an explicit `false` disables a module; everything else is enabled. */
export function parseTenantModules(features: unknown): TenantModuleMap {
  const modules = defaultTenantModules();
  const webModules = asRecord(asRecord(features)?.web_modules);
  if (!webModules) return modules;
  for (const module of TENANT_MODULES) {
    if (webModules[module.key] === false) modules[module.key] = false;
  }
  return modules;
}

export function isTenantModulePathHidden(href: string, modules: TenantModuleMap): boolean {
  const module = TENANT_MODULES.find((m) => m.path === href);
  return module ? !modules[module.key] : false;
}

/**
 * Merge validated module changes into the stored `features` object, keeping
 * any unrelated feature keys untouched.
 */
export function mergeModuleFeatures(
  currentFeatures: unknown,
  changes: Partial<TenantModuleMap>,
): Record<string, unknown> {
  const current = asRecord(currentFeatures) ?? {};
  const existingModules = asRecord(current.web_modules) ?? {};
  const nextWebModules: Record<string, unknown> = { ...existingModules };
  for (const module of TENANT_MODULES) {
    const value = changes[module.key];
    if (typeof value === 'boolean') nextWebModules[module.key] = value;
  }
  return { ...current, web_modules: nextWebModules };
}

export type ModuleUpdateValidation =
  | { ok: true; changes: Partial<TenantModuleMap> }
  | { ok: false; error: string };

export function validateModuleUpdate(body: unknown): ModuleUpdateValidation {
  const record = asRecord(body);
  if (!record) return { ok: false, error: 'Invalid JSON body' };
  const unknownTop = Object.keys(record).filter((k) => k !== 'modules');
  if (unknownTop.length > 0) {
    return { ok: false, error: `disallowed field(s): ${unknownTop.join(', ')}` };
  }
  const modules = asRecord(record.modules);
  if (!modules) return { ok: false, error: 'modules object is required' };
  const entries = Object.entries(modules);
  if (entries.length === 0) return { ok: false, error: 'At least one module toggle is required' };
  const changes: Partial<TenantModuleMap> = {};
  for (const [key, value] of entries) {
    if (!MODULE_KEYS.has(key)) {
      return { ok: false, error: `unknown module: ${key}` };
    }
    if (typeof value !== 'boolean') {
      return { ok: false, error: `module ${key} must be true or false` };
    }
    changes[key as TenantModuleKey] = value;
  }
  return { ok: true, changes };
}

/** Read the tenant's module map; lookup failures default to everything enabled. */
export async function readTenantModules(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<TenantModuleMap> {
  const { data, error } = await supabase
    .from('tenant_settings')
    .select('features')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !data) return defaultTenantModules();
  return parseTenantModules((data as { features?: unknown }).features);
}

export async function isTenantModuleEnabled(
  supabase: SupabaseClient,
  tenantId: string,
  key: TenantModuleKey,
): Promise<boolean> {
  const modules = await readTenantModules(supabase, tenantId);
  return modules[key];
}
