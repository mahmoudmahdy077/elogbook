import { describe, it, expect } from 'vitest';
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
});
