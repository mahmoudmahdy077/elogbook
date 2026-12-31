import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'crypto';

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

import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { GET, POST, DELETE } from '../route';

type Guard = Awaited<ReturnType<typeof requireTenantAdmin>>;
const ADMIN = {
  ok: true as const,
  profile: { id: 'p1', tenant_id: 't1', role: 'institution_admin' },
  user: { id: 'u1' },
} as unknown as Guard;
const DENIED = { ok: false as const, error: 'Forbidden', status: 403 as const } as unknown as Guard;

const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function postReq(body: unknown, contentLength?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (contentLength) headers['content-length'] = contentLength;
  return new Request('http://localhost/api/demo/admin/scim', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

function deleteReq(id?: string) {
  const url = id === undefined
    ? 'http://localhost/api/demo/admin/scim'
    : `http://localhost/api/demo/admin/scim?id=${id}`;
  return new Request(url, { method: 'DELETE' }) as unknown as Parameters<typeof DELETE>[0];
}

function mockServiceTokens(tokens: unknown[] = [], error: { message: string } | null = null) {
  const order = vi.fn(async () => ({ data: tokens, error }));
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn(() => ({ select })),
  } as never);
}

const TOKEN = {
  id: 'tok1',
  tenant_id: 't1',
  description: 'Okta',
  created_by: 'p1',
  created_at: '2026-12-31T07:00:00.000Z',
  last_used_at: null,
  revoked_at: null,
};

describe('/api/[tenant]/admin/scim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(ADMIN);
  });

  it('denies non-admins on GET, POST and DELETE before any RPC or service-role read', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);

    expect((await GET(new Request('http://localhost/api/demo/admin/scim') as never, ctx)).status).toBe(403);
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(403);
    expect((await DELETE(deleteReq('tok1'), ctx)).status).toBe(403);

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('GET keeps the Enterprise plan gate for SCIM', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { subscription_plans: { features: { scim: false } } },
      error: null,
    });
    const res = await GET(new Request('http://localhost/api/demo/admin/scim') as never, ctx);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Not available on your plan' });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('GET lists tenant tokens when the plan includes SCIM', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { subscription_plans: { features: { scim: true } } },
      error: null,
    });
    mockServiceTokens([TOKEN]);
    const res = await GET(new Request('http://localhost/api/demo/admin/scim') as never, ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tokens).toEqual([TOKEN]);
    expect(typeof body.scimUrl).toBe('string');
  });

  it('POST rejects oversized, invalid JSON and invalid description payloads before the RPC', async () => {
    expect((await POST(postReq({ description: 'Okta' }, '70000'), ctx)).status).toBe(413);

    const badJson = new Request('http://localhost/api/demo/admin/scim', {
      method: 'POST',
      body: '{',
    }) as unknown as Parameters<typeof POST>[0];
    expect((await POST(badJson, ctx)).status).toBe(400);
    expect((await POST(postReq(null), ctx)).status).toBe(400);
    expect((await POST(postReq({ description: 123 }), ctx)).status).toBe(400);
    expect((await POST(postReq({ description: 'x'.repeat(201) }), ctx)).status).toBe(400);

    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('POST creates a token through create_scim_token on the user client and returns plaintext once', async () => {
    mocks.rpc.mockResolvedValue({ data: { token: TOKEN }, error: null });
    const res = await POST(postReq({ description: '  Okta  ' }), ctx);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.token).toEqual(TOKEN);
    expect(body.plaintext).toMatch(/^scim_[0-9a-f]{64}$/);

    const expectedHash = crypto.createHash('sha256').update(body.plaintext, 'utf-8').digest('hex');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('create_scim_token', {
      p_token_hash: expectedHash,
      p_description: 'Okta',
    });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('POST normalises an omitted or blank description to null', async () => {
    mocks.rpc.mockResolvedValue({ data: { token: { ...TOKEN, description: null } }, error: null });
    const res = await POST(postReq({ description: '   ' }), ctx);
    expect(res.status).toBe(201);
    expect(mocks.rpc).toHaveBeenCalledWith('create_scim_token', {
      p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_description: null,
    });
  });

  it('POST maps RPC collision, authority, validation and unexpected failures', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'duplicate key' } });
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(409);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'active institution admin required' } });
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'invalid token hash' } });
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(400);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'Tenant not found' } });
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(404);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'audit write failed' } });
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await POST(postReq({ description: 'Okta' }), ctx)).status).toBe(500);
  });

  it('DELETE requires a token id before calling the RPC', async () => {
    const res = await DELETE(deleteReq(), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Token id is required' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('DELETE revokes a token through revoke_scim_token on the user client', async () => {
    mocks.rpc.mockResolvedValue({ data: { success: true, unchanged: false }, error: null });
    const res = await DELETE(deleteReq('tok1'), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('revoke_scim_token', { p_token_id: 'tok1' });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('DELETE maps missing/invalid id, authority and unexpected RPC failures', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'Token not found' } });
    expect((await DELETE(deleteReq('tok1'), ctx)).status).toBe(404);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid' } });
    expect((await DELETE(deleteReq('not-a-uuid'), ctx)).status).toBe(404);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'active institution admin required' } });
    expect((await DELETE(deleteReq('tok1'), ctx)).status).toBe(403);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'audit write failed' } });
    expect((await DELETE(deleteReq('tok1'), ctx)).status).toBe(500);

    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect((await DELETE(deleteReq('tok1'), ctx)).status).toBe(500);
  });
});
