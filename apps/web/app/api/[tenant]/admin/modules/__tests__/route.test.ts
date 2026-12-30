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
  return new Request('http://localhost/api/demo/admin/modules', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'content-length': '50' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof PUT>[0];
}

function mockAdminFeatures(features?: unknown) {
  const maybeSingle = vi.fn(async () => ({
    data: features === undefined ? null : { features },
    error: null,
  }));
  const select = vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) }));
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn(() => ({ select })),
  } as never);
}

const DEFAULT_MODULES = {
  reflections: true,
  milestones: true,
  benchmarks: true,
  compliance: true,
  duty_hours: true,
};

describe('/api/[tenant]/admin/modules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mocks.rpc.mockResolvedValue({
      data: {
        modules: { ...DEFAULT_MODULES, benchmarks: false },
        unchanged: false,
      },
      error: null,
    });
  });

  it('denies non-admins on GET and PUT', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);
    const res = await GET(new Request('http://localhost/api/demo/admin/modules') as never, ctx);
    expect(res.status).toBe(403);
    const put = await PUT(putReq({ modules: { benchmarks: false } }), ctx);
    expect(put.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns all modules enabled when no settings row exists', async () => {
    mockAdminFeatures(undefined);
    const res = await GET(new Request('http://localhost/api/demo/admin/modules') as never, ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.modules).toEqual(DEFAULT_MODULES);
  });

  it('returns stored disabled modules', async () => {
    mockAdminFeatures({ web_modules: { benchmarks: false } });
    const res = await GET(new Request('http://localhost/api/demo/admin/modules') as never, ctx);
    const body = await res.json();
    expect(body.modules.benchmarks).toBe(false);
    expect(body.modules.compliance).toBe(true);
  });

  it('rejects unknown modules, non-booleans and empty updates before the RPC', async () => {
    mockAdminFeatures({});
    expect((await PUT(putReq({ modules: { nope: false } }), ctx)).status).toBe(400);
    expect((await PUT(putReq({ modules: { benchmarks: 'off' } }), ctx)).status).toBe(400);
    expect((await PUT(putReq({ modules: {} }), ctx)).status).toBe(400);
    expect((await PUT(putReq({ wrong: true }), ctx)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('updates through the atomic RPC and returns the effective module map', async () => {
    const res = await PUT(putReq({ modules: { benchmarks: false, reflections: true } }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      modules: { ...DEFAULT_MODULES, benchmarks: false },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('set_tenant_modules', {
      p_changes: { benchmarks: false, reflections: true },
    });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('reports unchanged when the RPC finds no effective toggle change', async () => {
    mocks.rpc.mockResolvedValue({
      data: { modules: DEFAULT_MODULES, unchanged: true },
      error: null,
    });
    const res = await PUT(putReq({ modules: { benchmarks: true } }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      unchanged: true,
      modules: DEFAULT_MODULES,
    });
  });

  it('maps RPC authority, validation and missing-tenant errors', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'active institution admin required' },
    });
    expect((await PUT(putReq({ modules: { benchmarks: false } }), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '22023', message: 'invalid module update' },
    });
    expect((await PUT(putReq({ modules: { benchmarks: false } }), ctx)).status).toBe(400);

    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0002', message: 'Tenant not found' },
    });
    expect((await PUT(putReq({ modules: { benchmarks: false } }), ctx)).status).toBe(404);
  });

  it('returns 500 for an unexpected RPC error or missing RPC record', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'audit write failed' },
    });
    expect((await PUT(putReq({ modules: { benchmarks: false } }), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect((await PUT(putReq({ modules: { benchmarks: false } }), ctx)).status).toBe(500);
  });
});
