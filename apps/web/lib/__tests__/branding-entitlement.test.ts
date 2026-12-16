import { describe, it, expect, vi } from 'vitest';
import { hasBrandingEntitlement } from '../branding-entitlement';

function mockSupabase(result: { data: unknown; error?: unknown }) {
  const maybeSingle = vi.fn(async () => result);
  const eq2 = vi.fn(() => ({ maybeSingle }));
  const eq1 = vi.fn(() => ({ eq: eq2 }));
  const select = vi.fn(() => ({ eq: eq1 }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as never, from, select, eq1, eq2, maybeSingle };
}

describe('hasBrandingEntitlement', () => {
  it('allows a tenant whose active plan has custom_branding enabled', async () => {
    const m = mockSupabase({
      data: { subscription_plans: { features: { custom_branding: true, sso: true } } },
    });
    await expect(hasBrandingEntitlement(m.client, 'tenant-1')).resolves.toBe(true);
    expect(m.from).toHaveBeenCalledWith('subscriptions');
    expect(m.select).toHaveBeenCalledWith('subscription_plans!inner(features)');
    expect(m.eq1).toHaveBeenCalledWith('tenant_id', 'tenant-1');
    expect(m.eq2).toHaveBeenCalledWith('status', 'active');
  });

  it('denies when the plan omits custom_branding or sets it false', async () => {
    for (const features of [{}, { custom_branding: false }, { custom_branding: 'true' }]) {
      const m = mockSupabase({ data: { subscription_plans: { features } } });
      await expect(hasBrandingEntitlement(m.client, 'tenant-1')).resolves.toBe(false);
    }
  });

  it('denies when there is no active subscription or the plan is missing', async () => {
    for (const data of [null, {}, { subscription_plans: null }, { subscription_plans: {} }]) {
      const m = mockSupabase({ data });
      await expect(hasBrandingEntitlement(m.client, 'tenant-1')).resolves.toBe(false);
    }
  });

  it('denies on lookup error (fail closed)', async () => {
    const m = mockSupabase({ data: null, error: { message: 'boom' } });
    await expect(hasBrandingEntitlement(m.client, 'tenant-1')).resolves.toBe(false);
  });
});
