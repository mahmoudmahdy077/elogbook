import { describe, it, expect, vi } from 'vitest';
import {
  platformFeatureFlagItems,
  readPlatformWebFeatureFlags,
  validatePlatformFeatureFlagUpdate,
} from '../web-feature-flags';
import {
  applyPlatformFeatureFlags,
  defaultTenantModules,
  parsePlatformFeatureFlags,
  parseTenantModules,
} from '@/lib/tenant/modules';

describe('platform web feature flags helpers', () => {
  it('lists every allowlisted module as enabled by default', () => {
    const items = platformFeatureFlagItems(defaultTenantModules());
    expect(items.map((i) => i.key)).toEqual([
      'reflections',
      'milestones',
      'benchmarks',
      'compliance',
      'duty_hours',
    ]);
    expect(items.every((i) => i.enabled)).toBe(true);
  });

  it('parses only allowlisted rows with boolean enabled', () => {
    expect(
      parsePlatformFeatureFlags([
        { module_key: 'benchmarks', enabled: false },
        { module_key: 'milestones', enabled: 'false' },
        { module_key: 'billing', enabled: false },
        null,
      ]),
    ).toEqual({ benchmarks: false });
    expect(parsePlatformFeatureFlags('nope')).toEqual({});
  });

  it('platform disable wins over a tenant that left the module enabled', () => {
    const tenant = parseTenantModules({ web_modules: { benchmarks: true } });
    const effective = applyPlatformFeatureFlags(tenant, { benchmarks: false, compliance: true });
    expect(effective.benchmarks).toBe(false);
    expect(effective.compliance).toBe(true);
    expect(effective.reflections).toBe(true);
  });

  it('validates flag updates and rejects unknown keys or bad types', () => {
    expect(
      validatePlatformFeatureFlagUpdate({ module_key: 'benchmarks', enabled: false, reason: '  incident  ' }),
    ).toEqual({
      ok: true,
      value: { module_key: 'benchmarks', enabled: false, reason: 'incident' },
    });
    expect(
      validatePlatformFeatureFlagUpdate({ module_key: 'benchmarks', enabled: true }),
    ).toEqual({
      ok: true,
      value: { module_key: 'benchmarks', enabled: true, reason: '' },
    });
    expect(validatePlatformFeatureFlagUpdate({ module_key: 'billing', enabled: true }).ok).toBe(false);
    expect(validatePlatformFeatureFlagUpdate({ module_key: 'benchmarks', enabled: 'no' }).ok).toBe(false);
    expect(
      validatePlatformFeatureFlagUpdate({ module_key: 'benchmarks', enabled: true, extra: 1 }).ok,
    ).toBe(false);
    expect(
      validatePlatformFeatureFlagUpdate({ module_key: 'benchmarks', enabled: true, reason: 'x'.repeat(301) }).ok,
    ).toBe(false);
    expect(validatePlatformFeatureFlagUpdate(null).ok).toBe(false);
  });

  it('reads stored flags through the RPC and reports failure', async () => {
    const ok = await readPlatformWebFeatureFlags({
      rpc: vi.fn(async () => ({
        data: [{ module_key: 'duty_hours', enabled: false }],
        error: null,
      })),
    } as never);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.flags.duty_hours).toBe(false);
      expect(ok.flags.reflections).toBe(true);
    }
    const failed = await readPlatformWebFeatureFlags({
      rpc: vi.fn(async () => ({ data: null, error: { message: 'boom' } })),
    } as never);
    expect(failed.ok).toBe(false);
  });
});
