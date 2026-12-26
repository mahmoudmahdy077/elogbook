import { describe, it, expect, vi, beforeEach } from 'vitest';

// S5-L28: platform tenant creation goes through the atomic, audited RPC.

const { serverRpc } = vi.hoisted(() => ({ serverRpc: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({ rpc: serverRpc })),
}));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { POST } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'u1' } } as unknown as GuardResult;
const DENIED = { ok: false as const, error: 'Platform access required', status: 403 as const } as unknown as GuardResult;

const SAVED = {
  id: 't1',
  name: 'St. Marys Surgery',
  slug: 'st-marys',
  tenant_type: 'institution',
};

function postReq(body: unknown) {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

function rpcError(code: string, message: string) {
  return { data: null, error: { code, message } };
}

describe('POST /api/platform/tenants (S5-L28)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serverRpc.mockResolvedValue({ data: SAVED, error: null });
  });

  it('denies non-operators with 403 before calling the RPC', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await POST(postReq({ name: 'St. Marys', slug: 'st-marys' }));
    expect(res.status).toBe(403);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON with 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq('{not json'));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects a short name with 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ name: ' x ', slug: 'st-marys' }));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects an invalid slug with 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ name: 'St. Marys', slug: 'st marys!' }));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects reserved slugs before the RPC', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    for (const slug of ['global-community', 'platform', 'admin']) {
      const res = await POST(postReq({ name: 'Reserved Tenant', slug }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('That slug is reserved.');
    }
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('creates the tenant through the atomic RPC with normalised fields', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(
      postReq({ name: '  St. Marys Surgery  ', slug: '  ST-MARYS  ', tenant_type: 'individual' }),
    );
    expect(res.status).toBe(200);
    expect(serverRpc).toHaveBeenCalledWith('create_platform_tenant', {
      p_name: 'St. Marys Surgery',
      p_slug: 'st-marys',
      p_tenant_type: 'individual',
    });
    const body = await res.json();
    expect(body).toEqual({ success: true, tenant: SAVED });
  });

  it('defaults unknown tenant types to institution', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ name: 'St. Marys', slug: 'st-marys', tenant_type: 'clinic' }));
    expect(res.status).toBe(200);
    expect(serverRpc).toHaveBeenCalledWith('create_platform_tenant', expect.objectContaining({
      p_tenant_type: 'institution',
    }));
  });

  it('maps a duplicate slug to 409 with the existing message', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue(rpcError('23505', 'slug_taken'));
    const res = await POST(postReq({ name: 'St. Marys', slug: 'st-marys' }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('That slug is already taken.');
  });

  it('maps RPC authority and validation errors to 403 and 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValueOnce(rpcError('42501', 'active platform administrator required'));
    const forbidden = await POST(postReq({ name: 'St. Marys', slug: 'st-marys' }));
    expect(forbidden.status).toBe(403);

    serverRpc.mockResolvedValueOnce(rpcError('22023', 'name must be between 2 and 120 characters'));
    const invalid = await POST(postReq({ name: 'St. Marys', slug: 'st-marys' }));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error).toBe('name must be between 2 and 120 characters');
  });

  it('returns a generic 500 for unexpected RPC failures or missing data', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValueOnce(rpcError('XX000', 'internal detail'));
    const failed = await POST(postReq({ name: 'St. Marys', slug: 'st-marys' }));
    expect(failed.status).toBe(500);
    expect((await failed.json()).error).toBe('Could not create the tenant.');

    serverRpc.mockResolvedValueOnce({ data: null, error: null });
    const empty = await POST(postReq({ name: 'St. Marys', slug: 'st-marys' }));
    expect(empty.status).toBe(500);
  });
});
