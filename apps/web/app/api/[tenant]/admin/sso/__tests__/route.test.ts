import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    rpc: mocks.rpc,
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({ maybeSingle: mocks.maybeSingle })),
        })),
      })),
    })),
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
import { GET, POST, PUT, DELETE } from '../route';

type Guard = Awaited<ReturnType<typeof requireTenantAdmin>>;
const ADMIN = {
  ok: true as const,
  profile: { id: 'p1', tenant_id: 't1', role: 'institution_admin' },
  user: { id: 'u1' },
} as unknown as Guard;
const DENIED = { ok: false as const, error: 'Forbidden', status: 403 as const } as unknown as Guard;

const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function jsonReq(method: 'POST' | 'PUT', body: unknown) {
  return new Request('http://localhost/api/demo/admin/sso', {
    method,
    headers: { 'Content-Type': 'application/json', 'content-length': '100' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

function deleteReq(id?: string) {
  const url = id === undefined
    ? 'http://localhost/api/demo/admin/sso'
    : `http://localhost/api/demo/admin/sso?id=${id}`;
  return new Request(url, { method: 'DELETE' }) as unknown as Parameters<typeof DELETE>[0];
}

const EXISTING = {
  id: 'cfg-1',
  protocol: 'oidc',
  metadata_url: 'https://old.example.com/metadata',
  discovery_url: 'https://idp.example.com/.well-known/openid-configuration',
  idp_entity_id: 'entity',
  idp_certificate: 'cert',
  client_id: 'client',
  default_role: 'resident',
  is_active: true,
};

function mockService(opts: { existing?: typeof EXISTING | null; configs?: unknown[] } = {}) {
  const insert = vi.fn(async () => ({ error: null }));
  const single = vi.fn(async () => (
    opts.existing
      ? { data: opts.existing, error: null }
      : { data: null, error: { message: 'not found' } }
  ));
  const order = vi.fn(async () => ({ data: opts.configs ?? [], error: null }));
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn(() => {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.single = single;
      chain.order = order;
      chain.insert = insert;
      return chain;
    }),
  } as never);
  return { insert, single, order };
}

describe('/api/[tenant]/admin/sso', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(ADMIN);
  });

  it('denies non-admins on GET, POST, PUT and DELETE before any RPC or service-role call', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);

    expect((await GET(new Request('http://localhost/api/demo/admin/sso') as never, ctx)).status).toBe(403);
    expect((await POST(jsonReq('POST', { protocol: 'oidc', discovery_url: 'https://idp.example.com' }), ctx)).status).toBe(403);
    expect((await PUT(jsonReq('PUT', { id: 'cfg-1' }), ctx)).status).toBe(403);
    expect((await DELETE(deleteReq('cfg-1'), ctx)).status).toBe(403);

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('GET keeps the Enterprise plan gate for SSO', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { subscription_plans: { features: { sso: false } } },
      error: null,
    });
    const res = await GET(new Request('http://localhost/api/demo/admin/sso') as never, ctx);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Not available on your plan' });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('GET lists tenant configs when the plan includes SSO', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { subscription_plans: { features: { sso: true } } },
      error: null,
    });
    mockService({ configs: [EXISTING] });
    const res = await GET(new Request('http://localhost/api/demo/admin/sso') as never, ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configs: [EXISTING] });
  });

  it('POST validates protocol, role and protocol-specific URLs before the RPC', async () => {
    const bad = [
      { protocol: 'ldap' },
      { protocol: 'oidc', discovery_url: 'https://idp.example.com', default_role: 'admin' },
      { protocol: 'saml' },
      { protocol: 'oidc' },
    ];
    for (const body of bad) {
      expect((await POST(jsonReq('POST', body), ctx)).status).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('POST stores the SSO config through store_sso_config on the user client', async () => {
    mocks.rpc.mockResolvedValue({ data: { id: 'cfg-1', success: true }, error: null });
    const res = await POST(jsonReq('POST', {
      protocol: 'oidc',
      discovery_url: 'https://idp.example.com/.well-known/openid-configuration',
      idp_entity_id: 'entity',
      client_id: 'client',
      client_secret: 'secret',
      default_role: 'supervisor',
      is_active: false,
    }), ctx);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      config: { id: 'cfg-1', protocol: 'oidc', default_role: 'supervisor', is_active: false },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('store_sso_config', {
      p_protocol: 'oidc',
      p_metadata_url: null,
      p_discovery_url: 'https://idp.example.com/.well-known/openid-configuration',
      p_idp_entity_id: 'entity',
      p_idp_certificate: null,
      p_client_id: 'client',
      p_client_secret: 'secret',
      p_default_role: 'supervisor',
      p_is_active: false,
    });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('POST maps duplicate, authority, validation and unexpected RPC failures', async () => {
    const body = { protocol: 'oidc', discovery_url: 'https://idp.example.com' };

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'duplicate' } });
    expect((await POST(jsonReq('POST', body), ctx)).status).toBe(409);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'forbidden' }, error: null });
    expect((await POST(jsonReq('POST', body), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'OIDC requires a discovery URL' }, error: null });
    expect((await POST(jsonReq('POST', body), ctx)).status).toBe(400);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'audit write failed' } });
    expect((await POST(jsonReq('POST', body), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await POST(jsonReq('POST', body), ctx)).status).toBe(400);
  });

  it('PUT requires an id and returns 404 when the tenant config is missing', async () => {
    const noId = await PUT(jsonReq('PUT', { metadata_url: 'https://new.example.com' }), ctx);
    expect(noId.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();

    mockService({ existing: null });
    const missing = await PUT(jsonReq('PUT', { id: 'cfg-404', metadata_url: 'https://new.example.com' }), ctx);
    expect(missing.status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('PUT merges partial changes over the tenant row and calls store_sso_config with p_config_id', async () => {
    const svc = mockService({ existing: EXISTING });
    mocks.rpc.mockResolvedValue({ data: { id: 'cfg-1', success: true }, error: null });
    const res = await PUT(jsonReq('PUT', {
      id: 'cfg-1',
      metadata_url: 'https://new.example.com/metadata',
      default_role: 'supervisor',
    }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(mocks.rpc).toHaveBeenCalledWith('store_sso_config', {
      p_protocol: 'oidc',
      p_metadata_url: 'https://new.example.com/metadata',
      p_discovery_url: EXISTING.discovery_url,
      p_idp_entity_id: 'entity',
      p_idp_certificate: 'cert',
      p_client_id: 'client',
      p_client_secret: null,
      p_default_role: 'supervisor',
      p_is_active: true,
      p_config_id: 'cfg-1',
    });
    expect(svc.insert).not.toHaveBeenCalled();
  });

  it('PUT maps missing, forbidden, validation and unexpected RPC failures', async () => {
    mockService({ existing: EXISTING });
    const body = { id: 'cfg-1', metadata_url: 'https://new.example.com/metadata' };

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'SSO config not found or access denied' }, error: null });
    expect((await PUT(jsonReq('PUT', body), ctx)).status).toBe(404);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'forbidden' }, error: null });
    expect((await PUT(jsonReq('PUT', body), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'bad role' }, error: null });
    expect((await PUT(jsonReq('PUT', body), ctx)).status).toBe(400);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'audit write failed' } });
    expect((await PUT(jsonReq('PUT', body), ctx)).status).toBe(500);
  });

  it('DELETE requires an id before calling the RPC', async () => {
    const res = await DELETE(deleteReq(), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Config ID is required' });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('DELETE removes the config through delete_sso_config on the user client', async () => {
    mocks.rpc.mockResolvedValue({ data: { success: true }, error: null });
    const res = await DELETE(deleteReq('cfg-1'), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('delete_sso_config', { p_config_id: 'cfg-1' });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('DELETE maps missing, forbidden, validation and unexpected RPC failures', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid' } });
    expect((await DELETE(deleteReq('bad-id'), ctx)).status).toBe(404);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'SSO config not found' }, error: null });
    expect((await DELETE(deleteReq('cfg-404'), ctx)).status).toBe(404);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'forbidden' }, error: null });
    expect((await DELETE(deleteReq('cfg-1'), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValueOnce({ data: { error: 'Config ID is required' }, error: null });
    expect((await DELETE(deleteReq('cfg-1'), ctx)).status).toBe(400);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'audit write failed' } });
    expect((await DELETE(deleteReq('cfg-1'), ctx)).status).toBe(500);
  });
});
