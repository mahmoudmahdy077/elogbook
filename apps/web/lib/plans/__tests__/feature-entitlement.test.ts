import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getActivePlanFeatures,
  isPlanFeatureEnabled,
} from '../feature-entitlement';

function mockSupabase(result: { data: unknown; error: unknown }) {
  const maybeSingle = vi.fn(async () => result);
  const eqStatus = vi.fn(() => ({ maybeSingle }));
  const eqTenant = vi.fn(() => ({ eq: eqStatus }));
  const select = vi.fn(() => ({ eq: eqTenant }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as unknown as SupabaseClient, from, select, eqTenant, eqStatus, maybeSingle };
}

describe('plan feature entitlement', () => {
  it('returns the active plan features object', async () => {
    const m = mockSupabase({
      data: { subscription_plans: { features: { webhooks: true, scim: true } } },
      error: null,
    });
    const features = await getActivePlanFeatures(m.client, 'tenant-1');
    expect(features).toEqual({ webhooks: true, scim: true });
    expect(m.from).toHaveBeenCalledWith('subscriptions');
    expect(m.eqTenant).toHaveBeenCalledWith('tenant_id', 'tenant-1');
    expect(m.eqStatus).toHaveBeenCalledWith('status', 'active');
  });

  it('fails closed when the tenant has no active subscription', async () => {
    const m = mockSupabase({ data: null, error: null });
    expect(await getActivePlanFeatures(m.client, 'tenant-1')).toBeNull();
  });

  it('fails closed on lookup errors', async () => {
    const m = mockSupabase({ data: null, error: { message: 'db down' } });
    expect(await getActivePlanFeatures(m.client, 'tenant-1')).toBeNull();
  });

  it('fails closed when features are missing or malformed', async () => {
    mockSupabase({ data: { subscription_plans: {} }, error: null });
    const m = mockSupabase({
      data: { subscription_plans: { features: ['webhooks'] } },
      error: null,
    });
    expect(await getActivePlanFeatures(m.client, 'tenant-1')).toBeNull();
  });

  it('requires the flag to be exactly true', () => {
    const features = { webhooks: true, scim: false, sso: 'true' as unknown };
    expect(isPlanFeatureEnabled(features, 'webhooks')).toBe(true);
    expect(isPlanFeatureEnabled(features, 'scim')).toBe(false);
    expect(isPlanFeatureEnabled(features, 'sso')).toBe(false);
    expect(isPlanFeatureEnabled(features, 'missing')).toBe(false);
    expect(isPlanFeatureEnabled(null, 'webhooks')).toBe(false);
  });
});
