import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { POST, PUT, DELETE } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = {
  ok: true as const,
  user: { id: 'op1' },
  profile: { tenant_id: 't1' },
} as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

function req(method: string, body?: unknown, url = 'http://localhost/api/demo/admin/plans') {
  return {
    method,
    headers: new Headers({ 'content-type': 'application/json' }),
    url,
    json: async () => body,
  } as never;
}

const EXISTING_PLAN = {
  id: 'plan-1',
  name: 'Old Plan',
  slug: 'old-plan',
  price_monthly: 10,
  features: { sso: true },
  tenant_type: 'institution',
  max_residents: 50,
  stripe_price_id: null,
  is_custom: true,
};

function makeSupabase(opts: {
  existingSlug?: boolean;
  existingPlan?: Record<string, unknown> | null;
  activeSubscriptions?: number;
  deletePlan?: { is_custom: boolean } | null;
  rpcError?: { message: string } | null;
  rpcData?: unknown;
} = {}) {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({
    data: opts.rpcError ? null : (opts.rpcData ?? { id: 'plan-1' }),
    error: opts.rpcError ?? null,
    ...(rpcCalls.push({ name, args: args ?? {} }), {}),
  }));

  const supabase = {
    rpc,
    from(table: string) {
      if (table === 'subscriptions') {
        const result = Promise.resolve({ count: opts.activeSubscriptions ?? 0, error: null });
        return {
          select: () => ({
            eq: () => ({
              eq: () => result,
            }),
          }),
        };
      }
      if (table === 'subscription_plans') {
        return {
          select: () => ({
            eq: (column: string) => {
              if (column === 'slug') {
                return {
                  maybeSingle: async () => ({
                    data: opts.existingSlug ? { id: 'other-plan' } : null,
                    error: null,
                  }),
                };
              }
              return {
                maybeSingle: async () => ({ data: null, error: null }),
                single: async () => ({
                  data: opts.existingPlan === undefined ? EXISTING_PLAN : opts.existingPlan,
                  error: null,
                }),
              };
            },
          }),
        };
      }
      throw new Error(`unexpected table access: ${table}`);
    },
  };

  vi.mocked(createServerSupabase).mockResolvedValue(supabase as never);
  return { rpcCalls, rpc };
}

describe('/api/[tenant]/admin/plans authority', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies a tenant admin POST with the platform guard error', async () => {
    const db = makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await POST(req('POST', { name: 'X', slug: 'x', price_monthly: 1, tenant_type: 'institution' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Platform access required');
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('denies a tenant admin PUT and DELETE', async () => {
    const db = makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    expect((await PUT(req('PUT', { id: 'plan-1', name: 'X' }))).status).toBe(403);
    expect((await DELETE(req('DELETE', undefined, 'http://localhost/x?id=plan-1'))).status).toBe(403);
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('lets an active platform operator create a plan through the audited RPC', async () => {
    const db = makeSupabase({ rpcData: { id: 'plan-1', name: 'Operator Plan', slug: 'operator-plan' } });
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(req('POST', {
      name: 'Operator Plan',
      slug: 'operator-plan',
      price_monthly: 25,
      tenant_type: 'institution',
      custom_features: [{ key: 'sso', value: true }],
    }));
    expect(res.status).toBe(201);
    expect((await res.json()).plan).toMatchObject({ id: 'plan-1', slug: 'operator-plan' });
    expect(db.rpcCalls).toHaveLength(1);
    expect(db.rpcCalls[0]).toEqual({
      name: 'platform_save_subscription_plan',
      args: expect.objectContaining({
        p_id: null,
        p_name: 'Operator Plan',
        p_slug: 'operator-plan',
        p_price_monthly: 25,
        p_tenant_type: 'institution',
        p_custom_features: [{ key: 'sso', value: true }],
      }),
    });
  });

  it('rejects a duplicate slug before calling the RPC', async () => {
    const db = makeSupabase({ existingSlug: true });
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(req('POST', { name: 'X', slug: 'x', price_monthly: 1, tenant_type: 'institution' }));
    expect(res.status).toBe(409);
    expect(db.rpcCalls).toHaveLength(0);
  });

  it('lets an active platform operator update a plan and replace custom features via the RPC', async () => {
    const db = makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await PUT(req('PUT', {
      id: 'plan-1',
      name: 'Updated',
      custom_features: [{ key: 'sso', value: true }],
    }));
    expect(res.status).toBe(200);
    expect(db.rpcCalls[0]).toEqual({
      name: 'platform_save_subscription_plan',
      args: expect.objectContaining({
        p_id: 'plan-1',
        p_name: 'Updated',
        p_slug: 'old-plan',
        p_price_monthly: 10,
        p_max_residents: 50,
        p_features: { sso: true },
        p_custom_features: [{ key: 'sso', value: true }],
      }),
    });
  });

  it('keeps custom features untouched on update when the field is omitted', async () => {
    const db = makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await PUT(req('PUT', { id: 'plan-1', price_monthly: 15 }));
    expect(res.status).toBe(200);
    expect(db.rpcCalls[0].args.p_custom_features).toBeNull();
    expect(db.rpcCalls[0].args.p_price_monthly).toBe(15);
  });

  it('lets an active platform operator delete a custom plan through the audited RPC', async () => {
    const db = makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await DELETE(req('DELETE', undefined, 'http://localhost/x?id=plan-1'));
    expect(res.status).toBe(200);
    expect(db.rpcCalls[0]).toEqual({
      name: 'platform_delete_subscription_plan',
      args: { p_id: 'plan-1' },
    });
  });

  it('maps RPC not-found and validation errors to HTTP statuses', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    makeSupabase({ rpcError: { message: 'Plan not found' } });
    const notFound = await PUT(req('PUT', { id: 'plan-1', name: 'Updated' }));
    expect(notFound.status).toBe(404);

    makeSupabase({ rpcError: { message: 'price_monthly must be zero or greater' } });
    const badPrice = await PUT(req('PUT', { id: 'plan-1', price_monthly: -1 }));
    expect(badPrice.status).toBe(400);
  });
});
