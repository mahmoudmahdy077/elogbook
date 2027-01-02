import { describe, it, expect, vi, beforeEach } from 'vitest';

// T22 / S1-L37: theme publication validates against platform ceilings and
// publishes through the atomic `publish_tenant_branding` RPC (update, revision
// archive and audit row in one transaction). The route no longer writes to
// tenants, tenant_theme_revisions or audit_logs through the service-role client.

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

let planFeatures: Record<string, unknown> | null = { custom_branding: true };
const serverFrom = vi.fn((table: string) => {
  if (table === 'subscriptions') {
    return {
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({
              data: planFeatures ? { subscription_plans: { features: planFeatures } } : null,
              error: null,
            })),
          })),
        })),
      })),
    };
  }
  return {};
});

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } } })) },
    from: serverFrom,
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
import { GET, POST } from '../route';

type Guard = Awaited<ReturnType<typeof requireTenantAdmin>>;
const OPERATOR = {
  ok: true as const,
  profile: { id: 'p1', tenant_id: 't1' },
  user: { id: 'u1' },
} as unknown as Guard;
const DENIED = { ok: false as const, error: 'Forbidden', status: 403 as const } as unknown as Guard;

function postReq(body: unknown) {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'content-length': '20' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}
const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function mockAdmin(opts: {
  existing?: Record<string, unknown>;
  revision?: Record<string, unknown> | null;
  revisions?: Array<Record<string, unknown>>;
}) {
  const writes: string[] = [];
  const tenantsSingle = vi.fn(async () => ({ data: { custom_branding: opts.existing ?? {} }, error: null }));
  const tenantsSelectEq = vi.fn(() => ({ single: tenantsSingle }));
  const tenantsUpdate = vi.fn(() => {
    writes.push('tenants.update');
    return { eq: vi.fn(async () => ({ error: null })) };
  });
  const revSingle = vi.fn(async () => ({ data: opts.revision ?? null, error: null }));
  const revLimit = vi.fn(async () => ({ data: opts.revisions ?? [], error: null }));
  const revOrder = vi.fn(() => ({ limit: revLimit }));
  const revEq = vi.fn(() => ({
    single: revSingle,
    order: revOrder,
    eq: vi.fn(() => ({ single: revSingle })),
  }));
  const revInsert = vi.fn(() => {
    writes.push('tenant_theme_revisions.insert');
    return { select: vi.fn(() => ({ single: vi.fn(async () => ({ data: { id: 'x', version: 1 }, error: null })) })) };
  });
  const auditInsert = vi.fn(async () => {
    writes.push('audit_logs.insert');
    return { error: null };
  });
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'tenants') {
        return { select: vi.fn(() => ({ eq: tenantsSelectEq })), update: tenantsUpdate };
      }
      if (table === 'tenant_theme_revisions') {
        return { select: vi.fn(() => ({ eq: revEq })), insert: revInsert };
      }
      return { insert: auditInsert };
    }),
  } as never);
  return { writes };
}

function rpcOk(version = 4, revisionId = 'rev-4') {
  mocks.rpc.mockResolvedValueOnce({
    data: { success: true, branding: {}, version, revision_id: revisionId },
    error: null,
  });
}

describe('POST branding publish (T22 / S1-L37)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    planFeatures = { custom_branding: true };
    mocks.rpc.mockReset();
  });

  it('denies non-operators with 403', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('blocks publishing when the active plan lacks custom_branding (503) and does not write', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    planFeatures = { sso: true };
    const { writes } = mockAdmin({});
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toMatch(/plan/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('blocks publishing when there is no active subscription (503)', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    planFeatures = null;
    const { writes } = mockAdmin({});
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('GET is plan-gated too', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    planFeatures = {};
    mockAdmin({ existing: { primary_color: '#007AFF' } });
    const res = await GET(
      new Request('http://localhost/x') as unknown as Parameters<typeof GET>[0],
      ctx,
    );
    expect(res.status).toBe(503);
  });

  it('GET returns branding on an entitled plan', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    planFeatures = { custom_branding: true };
    mockAdmin({ existing: { primary_color: '#007AFF' } });
    const res = await GET(
      new Request('http://localhost/x') as unknown as Parameters<typeof GET>[0],
      ctx,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.branding.primary_color).toBe('#007AFF');
    expect(body.revisions).toEqual([]);
    expect(body.revisionsUnavailable).toBe(false);
  });

  it('GET lists sanitized branding revisions newest first', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    planFeatures = { custom_branding: true };
    mockAdmin({
      existing: { primary_color: '#007AFF' },
      revisions: [
        { id: 'r1', version: 1, created_at: '2026-12-17T08:00:00Z', config: { primary_color: '#111111', custom_css: 'bad' } },
        { id: 'r2', version: 2, created_at: '2026-12-18T09:05:00Z', config: { primary_color: '#007AFF' } },
      ],
    });
    const res = await GET(
      new Request('http://localhost/x') as unknown as Parameters<typeof GET>[0],
      ctx,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.revisions).toEqual([
      { id: 'r2', version: 2, createdAt: '2026-12-18T09:05:00Z', config: { primary_color: '#007AFF' } },
      { id: 'r1', version: 1, createdAt: '2026-12-17T08:00:00Z', config: { primary_color: '#111111' } },
    ]);
    expect(body.revisionsUnavailable).toBe(false);
  });

  it('blocks low-contrast themes without calling the RPC or touching tenants', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    const { writes } = mockAdmin({});
    const res = await POST(postReq({ primary_color: '#EEEEEE' }), ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(JSON.stringify(body)).toMatch(/contrast/i);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('publishes valid themes through the atomic RPC and never writes via service role', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    const { writes } = mockAdmin({ existing: {} });
    rpcOk(4, 'rev-4');
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.version).toBe(4);
    expect(body.revision_id).toBe('rev-4');
    expect(body.branding.primary_color).toBe('#007AFF');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('publish_tenant_branding', {
      p_config: { primary_color: '#007AFF' },
      p_revert: false,
    });
    expect(writes).toEqual([]);
  });

  it('normalizes the merged config before the atomic publish', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({ existing: { logo_url: 'https://cdn.example.com/logo.png', institution_name: 'Old' } });
    rpcOk(2, 'rev-2');
    const res = await POST(postReq({ primary_color: ' #007AFF ', footer_text: '  Demo  ' }), ctx);
    expect(res.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('publish_tenant_branding', {
      p_config: {
        primary_color: '#007AFF',
        footer_text: 'Demo',
      },
      p_revert: false,
    });
  });

  it('rejects disallowed keys', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({});
    const res = await POST(postReq({ primary_color: '#007AFF', custom_css: 'x' }), ctx);
    expect(res.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reverts by republishing a prior revision as a new version with p_revert true', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({
      existing: { primary_color: '#0A84FF' },
      revision: { config: { primary_color: '#007AFF' } },
    });
    rpcOk(6, 'rev-6');
    const res = await POST(postReq({ revert_revision_id: 'rev-1' }), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.branding.primary_color).toBe('#007AFF');
    expect(body.version).toBe(6);
    expect(mocks.rpc).toHaveBeenCalledWith('publish_tenant_branding', {
      p_config: { primary_color: '#007AFF' },
      p_revert: true,
    });
  });

  it('returns 404 for unknown revision ids', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({ revision: null });
    const res = await POST(postReq({ revert_revision_id: 'nope' }), ctx);
    expect(res.status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('maps RPC forbidden to 403', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({});
    mocks.rpc.mockResolvedValueOnce({ data: { error: 'forbidden' }, error: null });
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(403);
  });

  it('maps RPC plan-gate error to 503', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({});
    mocks.rpc.mockResolvedValueOnce({
      data: { error: 'Custom branding is not available on your plan' },
      error: null,
    });
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toMatch(/plan/i);
  });

  it('maps RPC validation errors to 400 with the database message', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({});
    mocks.rpc.mockResolvedValueOnce({
      data: { error: 'density must be compact or comfortable' },
      error: null,
    });
    const res = await POST(postReq({ primary_color: '#007AFF' }), ctx);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('density must be compact or comfortable');
  });

  it('returns 500 when the RPC fails or returns no published version', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({});
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    expect((await POST(postReq({ primary_color: '#007AFF' }), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await POST(postReq({ primary_color: '#007AFF' }), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValueOnce({ data: { success: true }, error: null });
    expect((await POST(postReq({ primary_color: '#007AFF' }), ctx)).status).toBe(500);
  });
});
