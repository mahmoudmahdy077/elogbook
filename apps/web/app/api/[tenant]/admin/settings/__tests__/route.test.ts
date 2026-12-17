import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } } })) },
  })),
}));
vi.mock('@/lib/supabase/require-admin', () => ({ requireTenantAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: vi.fn() }));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn(),
}));
vi.mock('@/lib/csrf', () => ({
  validateOrigin: vi.fn(() => null),
  defaultTrustedOrigins: vi.fn(() => []),
}));

import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { GET, PUT } from '../route';

type Guard = Awaited<ReturnType<typeof requireTenantAdmin>>;
const OPERATOR = {
  ok: true as const,
  profile: { id: 'p1', tenant_id: 't1' },
  user: { id: 'u1' },
} as unknown as Guard;
const DENIED = { ok: false as const, error: 'Forbidden', status: 403 as const } as unknown as Guard;

const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function putReq(body: unknown) {
  return new Request('http://localhost/api/demo/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'content-length': '50' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof PUT>[0];
}

function mockAdmin(opts: {
  existing?: { id: string; name: string; slug: string } | null;
  updated?: { name: string } | null;
}) {
  const calls = { update: [] as unknown[], audit: [] as unknown[] };
  const existing = opts.existing === undefined ? { id: 't1', name: 'Old Hospital', slug: 'demo' } : opts.existing;
  const selectSingle = vi.fn(async () => ({ data: existing, error: null }));
  const select = vi.fn(() => ({ eq: vi.fn(() => ({ single: selectSingle })) }));
  const maybeSingle = vi.fn(async () => ({
    data: opts.updated === undefined ? { name: 'New Hospital' } : opts.updated,
    error: null,
  }));
  const updateSelect = vi.fn(() => ({ maybeSingle }));
  const updateEq2 = vi.fn(() => ({ select: updateSelect }));
  const updateEq1 = vi.fn(() => ({ eq: updateEq2 }));
  const update = vi.fn((patch: unknown) => {
    calls.update.push(patch);
    return { eq: updateEq1 };
  });
  const auditInsert = vi.fn(async (row: unknown) => {
    calls.audit.push(row);
    return { error: null };
  });
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'tenants') return { select, update };
      return { insert: auditInsert };
    }),
  } as never);
  return { calls, update };
}

describe('/api/[tenant]/admin/settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
  });

  it('denies non-admins on GET', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);
    const res = await GET(new Request('http://localhost/api/demo/admin/settings') as never, ctx);
    expect(res.status).toBe(403);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns the institution name and fixed slug', async () => {
    mockAdmin({});
    const res = await GET(new Request('http://localhost/api/demo/admin/settings') as never, ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ settings: { name: 'Old Hospital', slug: 'demo' } });
  });

  it('rejects unknown keys and invalid names', async () => {
    mockAdmin({});
    const unknown = await PUT(putReq({ name: 'New Hospital', slug: 'hacked' }), ctx);
    expect(unknown.status).toBe(400);
    const tooShort = await PUT(putReq({ name: ' ' }), ctx);
    expect(tooShort.status).toBe(400);
  });

  it('updates the name and writes an audit row with before and after', async () => {
    const { calls } = mockAdmin({ updated: { name: 'New Hospital' } });
    const res = await PUT(putReq({ name: '  New   Hospital ' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      settings: { name: 'New Hospital', slug: 'demo' },
    });
    expect(calls.update).toHaveLength(1);
    expect((calls.update[0] as { name: string }).name).toBe('New Hospital');
    expect(calls.audit).toHaveLength(1);
    expect(calls.audit[0]).toMatchObject({
      tenant_id: 't1',
      user_id: 'u1',
      action: 'tenant_settings_update',
      resource_type: 'tenant',
      resource_id: 't1',
      changes: { before: { name: 'Old Hospital' }, after: { name: 'New Hospital' } },
    });
  });

  it('is a no-op without an audit row when the name is unchanged', async () => {
    const { calls } = mockAdmin({ existing: { id: 't1', name: 'Old Hospital', slug: 'demo' } });
    const res = await PUT(putReq({ name: 'Old Hospital' }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).unchanged).toBe(true);
    expect(calls.update).toHaveLength(0);
    expect(calls.audit).toHaveLength(0);
  });

  it('returns 409 when another change won the race', async () => {
    mockAdmin({ updated: null });
    const res = await PUT(putReq({ name: 'New Hospital' }), ctx);
    expect(res.status).toBe(409);
  });
});
