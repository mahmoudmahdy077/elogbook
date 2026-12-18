import { describe, it, expect, vi } from 'vitest';
import {
  defaultTenantModules,
  isTenantModulePathHidden,
  mergeModuleFeatures,
  parseTenantModules,
  readTenantModules,
  validateModuleUpdate,
} from '../modules';

describe('tenant module toggles helper', () => {
  it('defaults every module to enabled for missing or malformed settings', () => {
    expect(parseTenantModules(null)).toEqual(defaultTenantModules());
    expect(parseTenantModules({})).toEqual(defaultTenantModules());
    expect(parseTenantModules({ web_modules: 'bad' })).toEqual(defaultTenantModules());
    expect(parseTenantModules({ web_modules: { benchmarks: 'false', compliance: 0 } })).toEqual(
      defaultTenantModules(),
    );
  });

  it('disables only modules explicitly set to false', () => {
    const modules = parseTenantModules({
      web_modules: { benchmarks: false, reflections: false, compliance: true },
    });
    expect(modules.benchmarks).toBe(false);
    expect(modules.reflections).toBe(false);
    expect(modules.compliance).toBe(true);
    expect(modules.milestones).toBe(true);
    expect(isTenantModulePathHidden('/benchmarks', modules)).toBe(true);
    expect(isTenantModulePathHidden('/compliance', modules)).toBe(false);
    expect(isTenantModulePathHidden('/dashboard', modules)).toBe(false);
  });

  it('merges module changes while preserving unrelated feature keys', () => {
    const merged = mergeModuleFeatures(
      { ai_enabled: true, web_modules: { benchmarks: false, custom: 'keep' } },
      { benchmarks: true, duty_hours: false },
    );
    expect(merged).toEqual({
      ai_enabled: true,
      web_modules: {
        benchmarks: true,
        custom: 'keep',
        duty_hours: false,
      },
    });
  });

  it('validates updates: allowlisted boolean keys only, non-empty', () => {
    expect(validateModuleUpdate({ modules: { benchmarks: false } })).toEqual({
      ok: true,
      changes: { benchmarks: false },
    });
    expect(validateModuleUpdate({ modules: {} }).ok).toBe(false);
    expect(validateModuleUpdate({ modules: { nope: true } }).ok).toBe(false);
    expect(validateModuleUpdate({ modules: { benchmarks: 'no' } }).ok).toBe(false);
    expect(validateModuleUpdate({ modules: { benchmarks: true }, extra: 1 }).ok).toBe(false);
    expect(validateModuleUpdate(null).ok).toBe(false);
  });

  it('readTenantModules falls back to enabled when the lookup fails', async () => {
    const failing = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: { message: 'boom' } }),
          }),
        }),
      }),
    };
    await expect(readTenantModules(failing as never, 't1')).resolves.toEqual(
      defaultTenantModules(),
    );
  });

  it('readTenantModules applies platform-wide switches on top of tenant settings', async () => {
    const rpc = vi.fn(async () => ({
      data: [
        { module_key: 'benchmarks', enabled: false },
        { module_key: 'milestones', enabled: true },
      ],
      error: null,
    }));
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { features: { web_modules: { benchmarks: true, reflections: false } } },
              error: null,
            }),
          }),
        }),
      }),
      rpc,
    };
    const modules = await readTenantModules(client as never, 't1');
    expect(rpc).toHaveBeenCalledWith('get_platform_web_feature_flags');
    expect(modules).toEqual({
      reflections: false,
      milestones: true,
      benchmarks: false,
      compliance: true,
      duty_hours: true,
    });
  });

  it('readTenantModules keeps tenant settings when the platform flag read fails', async () => {
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { features: { web_modules: { compliance: false } } },
              error: null,
            }),
          }),
        }),
      }),
      rpc: vi.fn(async () => ({ data: null, error: { message: 'rpc missing' } })),
    };
    const modules = await readTenantModules(client as never, 't1');
    expect(modules.compliance).toBe(false);
    expect(modules.benchmarks).toBe(true);
  });
});
