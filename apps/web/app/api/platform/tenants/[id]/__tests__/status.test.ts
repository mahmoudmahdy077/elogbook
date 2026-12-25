import { describe, it, expect, vi, beforeEach } from 'vitest';

// T18 + S5-L27: platform tenant lifecycle. Suspension is authority-checked,
// concurrency-guarded, and audited transactionally in platform_audit_logs.

const { serverRpc } = vi.hoisted(() => ({ serverRpc: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({ rpc: serverRpc })),
}));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { POST } from '../status/route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'u1' } } as unknown as GuardResult;
const DENIED = { ok: false as const, error: 'Platform access required', status: 403 as const } as unknown as GuardResult;

function postReq(body: unknown) {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const SAVED = {
  id: 't1',
  slug: 'demo',
  status: 'suspended',
  status_reason: 'nonpayment',
  status_changed_at: '2026-12-16T00:00:00.000Z',
  updated_at: '2026-12-16T00:00:00.000Z',
};

function rpcError(code: string, message: string) {
  return { data: null, error: { code, message } };
}

describe('POST /api/platform/tenants/[id]/status (T18 + S5-L27)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serverRpc.mockResolvedValue({ data: SAVED, error: null });
  });

  it('denies non-operators with 403 before calling the RPC', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await POST(postReq({ status: 'suspended' }), ctx('t1'));
    expect(res.status).toBe(403);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects unknown statuses with 400 before calling the RPC', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ status: 'deleted' }), ctx('t1'));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('rejects an oversized reason with 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(postReq({ status: 'suspended', reason: 'x'.repeat(301) }), ctx('t1'));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('suspends through the atomic RPC with the expected timestamp', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const res = await POST(
      postReq({
        status: 'suspended',
        reason: '  nonpayment  ',
        expectedUpdatedAt: '2026-09-01T00:00:00.000Z',
      }),
      ctx('t1'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      success: true,
      status: 'suspended',
      statusChangedAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    });
    expect(serverRpc).toHaveBeenCalledOnce();
    expect(serverRpc).toHaveBeenCalledWith('set_tenant_lifecycle_status', {
      p_tenant_id: 't1',
      p_status: 'suspended',
      p_reason: 'nonpayment',
      p_expected_updated_at: '2026-09-01T00:00:00.000Z',
      p_expectation_set: true,
    });
  });

  it('omits the expectation when expectedUpdatedAt is absent', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue({
      data: { ...SAVED, status: 'active', status_reason: null },
      error: null,
    });
    const res = await POST(postReq({ status: 'active' }), ctx('t1'));
    expect(res.status).toBe(200);
    expect(serverRpc).toHaveBeenCalledWith('set_tenant_lifecycle_status', {
      p_tenant_id: 't1',
      p_status: 'active',
      p_reason: null,
      p_expected_updated_at: null,
      p_expectation_set: false,
    });
  });

  it('returns 409 on stale edits (optimistic concurrency)', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue(rpcError('P0003', 'tenant_conflict'));
    const res = await POST(
      postReq({ status: 'archived', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }),
      ctx('t1'),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('Tenant changed since you loaded it; reload and retry');
  });

  it('returns 404 for unknown tenants', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue(rpcError('P0002', 'Tenant not found'));
    const res = await POST(postReq({ status: 'suspended' }), ctx('nope'));
    expect(res.status).toBe(404);
  });

  it('returns 403 when operator authority was revoked before the RPC ran', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue(rpcError('42501', 'active platform administrator required'));
    const res = await POST(postReq({ status: 'suspended' }), ctx('t1'));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('active platform administrator required');
  });

  it('returns 500 when the transactional write or audit insert fails', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue(rpcError('XX000', 'audit write failed'));
    const res = await POST(postReq({ status: 'suspended' }), ctx('t1'));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('audit write failed');
  });

  it('returns 500 when the RPC returns no record', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    serverRpc.mockResolvedValue({ data: null, error: null });
    const res = await POST(postReq({ status: 'suspended' }), ctx('t1'));
    expect(res.status).toBe(500);
  });

  it('rejects malformed JSON with 400', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    const req = new Request('http://localhost/x', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    }) as unknown as Parameters<typeof POST>[0];
    const res = await POST(req, ctx('t1'));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });
});
