import { describe, it, expect } from 'vitest';
import { tenantHasWebhooksPlan } from '../plan-gate';

function fakeClient(result: { data: unknown; error?: unknown }) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: result.data, error: result.error ?? null }),
          }),
        }),
      }),
    }),
  } as never;
}

describe('tenantHasWebhooksPlan', () => {
  it('is true only when the active plan features set webhooks true', async () => {
    expect(await tenantHasWebhooksPlan(fakeClient({ data: { subscription_plans: { features: { webhooks: true } } } }), 't1')).toBe(true);
    expect(await tenantHasWebhooksPlan(fakeClient({ data: { subscription_plans: { features: { webhooks: false } } } }), 't1')).toBe(false);
    expect(await tenantHasWebhooksPlan(fakeClient({ data: { subscription_plans: { features: null } } }), 't1')).toBe(false);
    expect(await tenantHasWebhooksPlan(fakeClient({ data: null }), 't1')).toBe(false);
  });
});
