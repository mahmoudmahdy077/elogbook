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

function makeSupabase() {
  const inserted: Record<string, Record<string, unknown>[]> = {
    subscription_plans: [],
    custom_plan_features: [],
    audit_logs: [],
  };
  const updated: Record<string, unknown>[] = [];
  const deleted: string[] = [];

  const supabase = {
    from(table: string) {
      if (table === 'subscriptions') {
        const result = Promise.resolve({ count: 0, error: null });
        return {
          select: () => ({
            eq: () => ({
              eq: () => result,
            }),
          }),
        };
      }
      if (table === 'custom_plan_features') {
        return {
          insert: vi.fn(async (row: Record<string, unknown>) => {
            inserted.custom_plan_features.push(row);
            return { error: null };
          }),
          delete: () => ({
            eq: vi.fn(async () => {
              deleted.push(table);
              return { error: null };
            }),
          }),
        };
      }
      if (table === 'audit_logs') {
        return {
          insert: vi.fn(async (row: Record<string, unknown>) => {
            inserted.audit_logs.push(row);
            return { error: null };
          }),
        };
      }
      // subscription_plans
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
            single: async () => ({
              data: { id: 'plan-1', is_custom: true, name: 'Old' },
              error: null,
            }),
          }),
        }),
        insert: (row: Record<string, unknown>) => {
          inserted.subscription_plans.push(row);
          return {
            select: () => ({
              single: async () => ({ data: { id: 'plan-1', ...row }, error: null }),
            }),
          };
        },
        update: (row: Record<string, unknown>) => {
          updated.push(row);
          return {
            eq: async () => ({ error: null }),
          };
        },
        delete: () => ({
          eq: vi.fn(async (id: string) => {
            deleted.push(`plan:${id}`);
            return { error: null };
          }),
        }),
      };
    },
  };

  vi.mocked(createServerSupabase).mockResolvedValue(supabase as never);
  return { inserted, updated, deleted };
}

describe('/api/[tenant]/admin/plans authority', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies a tenant admin POST with the platform guard error', async () => {
    makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await POST(req('POST', { name: 'X', slug: 'x', price_monthly: 1, tenant_type: 'institution' }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Platform access required');
  });

  it('denies a tenant admin PUT and DELETE', async () => {
    makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    expect((await PUT(req('PUT', { id: 'plan-1', name: 'X' }))).status).toBe(403);
    expect((await DELETE(req('DELETE', undefined, 'http://localhost/x?id=plan-1'))).status).toBe(403);
  });

  it('lets an active platform operator create a plan and writes an audit row', async () => {
    const db = makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(req('POST', {
      name: 'Operator Plan',
      slug: 'operator-plan',
      price_monthly: 25,
      tenant_type: 'institution',
    }));
    expect(res.status).toBe(201);
    expect(db.inserted.subscription_plans).toHaveLength(1);
    expect(db.inserted.subscription_plans[0]).toMatchObject({
      slug: 'operator-plan',
      created_by: 'op1',
    });
    expect(db.inserted.audit_logs[0]).toMatchObject({ tenant_id: 't1', action: 'create_plan' });
  });

  it('lets an active platform operator update a plan and its custom features', async () => {
    makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await PUT(req('PUT', {
      id: 'plan-1',
      name: 'Updated',
      custom_features: [{ key: 'sso', value: true }],
    }));
    expect(res.status).toBe(200);
  });

  it('lets an active platform operator delete a custom plan', async () => {
    makeSupabase();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await DELETE(req('DELETE', undefined, 'http://localhost/x?id=plan-1'));
    expect(res.status).toBe(200);
  });
});
