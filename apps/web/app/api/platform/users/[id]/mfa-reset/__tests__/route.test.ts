import { describe, it, expect, vi, beforeEach } from 'vitest';

// S5-L29: platform MFA reset completes through the atomic, audited RPC.

const { serverRpc, adminMaybeSingle, fromMock, deleteFactors } = vi.hoisted(() => ({
  serverRpc: vi.fn(),
  adminMaybeSingle: vi.fn(),
  fromMock: vi.fn(),
  deleteFactors: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({ rpc: serverRpc })),
}));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: vi.fn(() => ({ from: fromMock })),
}));
vi.mock('@/lib/supabase/mfa-admin', () => ({ deleteAllMfaFactors: deleteFactors }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { POST } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'op-1' } } as unknown as GuardResult;
const DENIED = { ok: false as const, error: 'Platform access required', status: 403 as const } as unknown as GuardResult;

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';
const TARGET = {
  id: PROFILE_ID,
  user_id: '22222222-2222-4222-8222-222222222222',
  tenant_id: '33333333-3333-4333-8333-333333333333',
  role: 'resident',
};
const COMPLETED = { factors_removed: 2, reenroll: true, auth_epoch: 1 };

function postReq(body: unknown, origin: string | null = 'http://localhost') {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (origin) headers.Origin = origin;
  return new Request('http://localhost/x', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function rpcError(code: string, message: string) {
  return { data: null, error: { code, message } };
}

describe('POST /api/platform/users/[id]/mfa-reset (S5-L29)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fromMock.mockReturnValue({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle: adminMaybeSingle })),
      })),
    });
    adminMaybeSingle.mockResolvedValue({ data: TARGET, error: null });
    deleteFactors.mockResolvedValue(2);
    serverRpc.mockResolvedValue({ data: COMPLETED, error: null });
  });

  it('rejects cross-origin requests before the platform guard', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ reason: 'lost phone' }, 'https://evil.example'), ctx(PROFILE_ID));
    expect(res.status).toBe(403);
    expect(requirePlatformAdmin).not.toHaveBeenCalled();
    expect(deleteFactors).not.toHaveBeenCalled();
  });

  it('denies non-operators with 403 before looking up or deleting factors', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(res.status).toBe(403);
    expect(fromMock).not.toHaveBeenCalled();
    expect(deleteFactors).not.toHaveBeenCalled();
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON with 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq('{not json'), ctx(PROFILE_ID));
    expect(res.status).toBe(400);
    expect(deleteFactors).not.toHaveBeenCalled();
  });

  it('requires a trimmed reason of at least 3 characters', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    for (const reason of [undefined, '', '  ab  ', 42]) {
      const res = await POST(postReq({ reason }), ctx(PROFILE_ID));
      expect(res.status).toBe(400);
    }
    expect(deleteFactors).not.toHaveBeenCalled();
  });

  it('rejects an overlong reason instead of silently truncating it', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ reason: 'x'.repeat(301) }), ctx(PROFILE_ID));
    expect(res.status).toBe(400);
    expect(deleteFactors).not.toHaveBeenCalled();
  });

  it('returns 404 when the profile does not exist', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    adminMaybeSingle.mockResolvedValue({ data: null, error: null });
    const res = await POST(postReq({ reason: 'lost phone' }), ctx('nope'));
    expect(res.status).toBe(404);
    expect(deleteFactors).not.toHaveBeenCalled();
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('returns 502 and skips the RPC when factor removal fails', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    deleteFactors.mockRejectedValue(new Error('gotrue 500'));
    const res = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(res.status).toBe(502);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('completes the reset through the audited RPC with the trimmed reason', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ reason: '  lost phone  ' }), ctx(PROFILE_ID));
    expect(res.status).toBe(200);
    expect(fromMock).toHaveBeenCalledWith('profiles');
    expect(deleteFactors).toHaveBeenCalledWith(TARGET.user_id);
    expect(serverRpc).toHaveBeenCalledWith('complete_platform_mfa_reset', {
      p_profile_id: PROFILE_ID,
      p_factors_removed: 2,
      p_reason: 'lost phone',
    });
    expect(await res.json()).toEqual({ success: true, factors_removed: 2, reenroll: true });
  });

  it('maps RPC authority, validation and missing-profile errors', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);

    serverRpc.mockResolvedValueOnce(rpcError('42501', 'active platform administrator required'));
    const forbidden = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json()).error).toBe('active platform administrator required');

    serverRpc.mockResolvedValueOnce(rpcError('22023', 'reason must be at least 3 characters'));
    const invalid = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(invalid.status).toBe(400);

    serverRpc.mockResolvedValueOnce(rpcError('P0002', 'User not found'));
    const missing = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(missing.status).toBe(404);
  });

  it('returns 500 when the atomic epoch/audit RPC fails or returns no record', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValueOnce(rpcError('XX000', 'audit write failed'));
    const failed = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(failed.status).toBe(500);
    expect((await failed.json()).error).toBe('Factors removed but the sessions were not revoked');

    serverRpc.mockResolvedValueOnce({ data: null, error: null });
    const empty = await POST(postReq({ reason: 'lost phone' }), ctx(PROFILE_ID));
    expect(empty.status).toBe(500);
  });
});
