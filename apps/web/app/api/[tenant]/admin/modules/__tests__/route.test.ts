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
  return new Request('http://localhost/api/demo/admin/modules', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'content-length': '50' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof PUT>[0];
}

function mockAdmin(opts: { features?: unknown; upsertError?: { message: string } | null } = {}) {
  const calls = {
    upserts: [] as unknown[],
    audits: [] as unknown[],
  };
  const maybeSingle = vi.fn(async () => ({
    data: opts.features === undefined ? null : { features: opts.features },
    error: null,
  }));
  const select = vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) }));
  const upsert = vi.fn(async (row: unknown) => {
    calls.upserts.push(row);
    return { error: opts.upsertError ?? null };
  });
  const auditInsert = vi.fn(async (row: unknown) => {
    calls.audits.push(row);
    return { error: null };
  });
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'tenant_settings') return { select, upsert };
      return { insert: auditInsert };
    }),
  } as never);
  return { calls };
}

describe('/api/[tenant]/admin/modules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
  });

  it('denies non-admins on GET and PUT', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);
    const res = await GET(new Request('http://localhost/api/demo/admin/modules') as never, ctx);
    expect(res.status).toBe(403);
    const put = await PUT(putReq({ modules: { benchmarks: false } }), ctx);
    expect(put.status).toBe(403);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns all modules enabled when no settings row exists', async () => {
    mockAdmin({});
    const res = await GET(new Request('http://localhost/api/demo/admin/modules') as never, ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.modules.benchmarks).toBe(true);
    expect(body.modules.reflections).toBe(true);
  });

  it('returns stored disabled modules', async () => {
    mockAdmin({ features: { web_modules: { benchmarks: false } } });
    const res = await GET(new Request('http://localhost/api/demo/admin/modules') as never, ctx);
    const body = await res.json();
    expect(body.modules.benchmarks).toBe(false);
    expect(body.modules.compliance).toBe(true);
  });

  it('rejects unknown modules, non-booleans and empty updates', async () => {
    mockAdmin({});
    expect((await PUT(putReq({ modules: { nope: false } }), ctx)).status).toBe(400);
    expect((await PUT(putReq({ modules: { benchmarks: 'off' } }), ctx)).status).toBe(400);
    expect((await PUT(putReq({ modules: {} }), ctx)).status).toBe(400);
    expect((await PUT(putReq({ wrong: true }), ctx)).status).toBe(400);
  });

  it('saves merged features and writes an audit row with before/after', async () => {
    const { calls } = mockAdmin({
      features: { ai_enabled: true, web_modules: { benchmarks: true } },
    });
    const res = await PUT(putReq({ modules: { benchmarks: false, reflections: true } }), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.modules.benchmarks).toBe(false);
    expect(calls.upserts).toHaveLength(1);
    expect(calls.upserts[0]).toMatchObject({
      tenant_id: 't1',
      features: {
        ai_enabled: true,
        web_modules: { benchmarks: false, reflections: true },
      },
    });
    expect(calls.audits).toHaveLength(1);
    expect(calls.audits[0]).toMatchObject({
      tenant_id: 't1',
      user_id: 'u1',
      action: 'tenant_modules_update',
      resource_type: 'tenant_settings',
      resource_id: 't1',
      changes: {
        before: { web_modules: expect.objectContaining({ benchmarks: true }) },
        after: { web_modules: expect.objectContaining({ benchmarks: false, reflections: true }) },
      },
    });
  });

  it('is a no-op without upsert or audit row when nothing changes', async () => {
    const { calls } = mockAdmin({ features: { web_modules: { benchmarks: true } } });
    const res = await PUT(putReq({ modules: { benchmarks: true } }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).unchanged).toBe(true);
    expect(calls.upserts).toHaveLength(0);
    expect(calls.audits).toHaveLength(0);
  });
});
