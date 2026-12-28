import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } } })) },
    rpc: mocks.rpc,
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
} = {}) {
  const calls = { update: [] as unknown[], insert: [] as unknown[] };
  const existing = opts.existing === undefined ? { id: 't1', name: 'Old Hospital', slug: 'demo' } : opts.existing;
  const selectSingle = vi.fn(async () => ({ data: existing, error: null }));
  const select = vi.fn(() => ({ eq: vi.fn(() => ({ single: selectSingle })) }));
  const update = vi.fn((patch: unknown) => {
    calls.update.push(patch);
    return {};
  });
  const insert = vi.fn((row: unknown) => {
    calls.insert.push(row);
    return {};
  });
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'tenants') return { select, update };
      return { insert };
    }),
  } as never);
  return { calls };
}

describe('/api/[tenant]/admin/settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({
      data: { name: 'New Hospital', slug: 'demo', unchanged: false },
      error: null,
    });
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
    const control = await PUT(putReq({ name: 'New\nHospital' }), ctx);
    expect(control.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('renames through the atomic RPC with optimistic concurrency and never mutates through service role', async () => {
    const { calls } = mockAdmin({});
    const res = await PUT(putReq({ name: '  New   Hospital ' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      settings: { name: 'New Hospital', slug: 'demo' },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('rename_tenant_institution', {
      p_name: 'New Hospital',
      p_expected_name: 'Old Hospital',
      p_expectation_set: true,
    });
    expect(calls.update).toHaveLength(0);
    expect(calls.insert).toHaveLength(0);
  });

  it('is a no-op without calling the RPC when the name is unchanged', async () => {
    mockAdmin({});
    const res = await PUT(putReq({ name: 'Old Hospital' }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).unchanged).toBe(true);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('returns 409 when another change won the race (P0003)', async () => {
    mockAdmin({});
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0003', message: 'tenant_conflict' },
    });
    const res = await PUT(putReq({ name: 'New Hospital' }), ctx);
    expect(res.status).toBe(409);
  });

  it('maps RPC authority, validation and missing-tenant errors', async () => {
    mockAdmin({});
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'active institution admin required' } });
    expect((await PUT(putReq({ name: 'New Hospital' }), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'invalid institution name' } });
    expect((await PUT(putReq({ name: 'New Hospital' }), ctx)).status).toBe(400);

    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'Tenant not found' } });
    expect((await PUT(putReq({ name: 'New Hospital' }), ctx)).status).toBe(404);
  });

  it('returns 500 for an unexpected RPC error or missing RPC record', async () => {
    mockAdmin({});
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'audit write failed' } });
    expect((await PUT(putReq({ name: 'New Hospital' }), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect((await PUT(putReq({ name: 'New Hospital' }), ctx)).status).toBe(500);
  });

  it('returns 200 unchanged when the RPC reports the same name won the race', async () => {
    mockAdmin({});
    mocks.rpc.mockResolvedValue({
      data: { name: 'Old Hospital', slug: 'demo', unchanged: true },
      error: null,
    });
    const res = await PUT(putReq({ name: 'New Hospital' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      unchanged: true,
      settings: { name: 'Old Hospital', slug: 'demo' },
    });
  });
});
