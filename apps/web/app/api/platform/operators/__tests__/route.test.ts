import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: vi.fn() }));
vi.mock('@/lib/csrf', () => ({
  validateOrigin: vi.fn(() => null),
  defaultTrustedOrigins: vi.fn(() => ['https://app.elogbook.dev']),
}));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));

import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin } from '@/lib/csrf';
import { GET, POST } from '../route';
import { PATCH } from '../[id]/route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'op-1' } } as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

const ROW = {
  user_id: '11111111-1111-4111-8111-111111111111',
  status: 'active',
  reason: 'cover',
  granted_by: 'op-1',
  created_at: '2026-12-16T10:00:00.000Z',
  updated_at: '2026-12-16T10:00:00.000Z',
};

function mockServer(rpcResult: { data?: unknown; error?: { message: string } | null } = {}) {
  const rpc = vi.fn(async () => ({
    data: rpcResult.data ?? ROW,
    error: rpcResult.error ?? null,
  }));
  vi.mocked(createServerSupabase).mockResolvedValue({ rpc } as never);
  return { rpc };
}

function mockAdmin(opts: { rows?: unknown[]; profiles?: unknown[]; listError?: { message: string } | null } = {}) {
  const limit = vi.fn(async () => ({ data: opts.rows ?? [ROW], error: opts.listError ?? null }));
  const order = vi.fn(() => ({ limit }));
  const adminSelect = vi.fn(() => ({ order }));
  const inFn = vi.fn(async () => ({ data: opts.profiles ?? [], error: null }));
  const profileSelect = vi.fn(() => ({ in: inFn }));
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'profiles') return { select: profileSelect };
      return { select: adminSelect };
    }),
  } as never);
  return { limit, inFn };
}

function postReq(body: unknown) {
  return new Request('https://app.elogbook.dev/api/platform/operators', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

function patchReq(body: unknown) {
  return new Request('https://app.elogbook.dev/api/platform/operators/x', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: ROW.user_id }) };

describe('/api/platform/operators', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(validateOrigin).mockReturnValue(null);
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
  });

  it('denies non-platform callers on every method', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    expect((await GET()).status).toBe(403);
    expect((await POST(postReq({ user_id: ROW.user_id }))).status).toBe(403);
    expect((await PATCH(patchReq({ status: 'suspended' }), ctx)).status).toBe(403);
  });

  it('lists operators with profile display names', async () => {
    mockAdmin({ profiles: [{ user_id: ROW.user_id, full_name: 'Mona Operator', role: 'admin' }] });
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.operators).toHaveLength(1);
    expect(json.operators[0]).toMatchObject({
      user_id: ROW.user_id,
      display_name: 'Mona Operator',
      role: 'admin',
      status: 'active',
    });
  });

  it('returns 500 when the registry query fails', async () => {
    mockAdmin({ listError: { message: 'boom' } });
    expect((await GET()).status).toBe(500);
  });

  it('validates grant input before calling the RPC', async () => {
    const { rpc } = mockServer();
    expect((await POST(postReq({ user_id: 'not-a-uuid' }))).status).toBe(400);
    expect((await POST(postReq({ user_id: ROW.user_id, reason: 'x'.repeat(301) }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('grants through the audited SECURITY DEFINER RPC', async () => {
    const { rpc } = mockServer();
    const res = await POST(postReq({ user_id: ROW.user_id, reason: ' cover shift ' }));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('grant_platform_admin', {
      p_user_id: ROW.user_id,
      p_reason: 'cover shift',
    });
    expect((await res.json()).success).toBe(true);
  });

  it('maps RPC failures to honest status codes', async () => {
    mockServer({ error: { message: 'target user has no profile' } });
    expect((await POST(postReq({ user_id: ROW.user_id }))).status).toBe(404);
    mockServer({ error: { message: 'active platform administrator required' } });
    expect((await POST(postReq({ user_id: ROW.user_id }))).status).toBe(403);
  });

  it('validates operator status changes', async () => {
    const { rpc } = mockServer();
    expect((await PATCH(patchReq({ status: 'deleted' }), ctx)).status).toBe(400);
    expect((await PATCH(patchReq({ status: 'active' }), { params: Promise.resolve({ id: 'nope' }) })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('changes operator status and surfaces the last-active-admin guard', async () => {
    const { rpc } = mockServer({ data: { ...ROW, status: 'suspended' } });
    const res = await PATCH(patchReq({ status: 'suspended', reason: 'leave' }), ctx);
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('set_platform_admin_status', {
      p_user_id: ROW.user_id,
      p_status: 'suspended',
      p_reason: 'leave',
    });
    mockServer({ error: { message: 'cannot remove the last active platform administrator' } });
    expect((await PATCH(patchReq({ status: 'revoked' }), ctx)).status).toBe(409);
  });

  it('blocks cross-origin writes', async () => {
    mockServer();
    vi.mocked(validateOrigin).mockReturnValue(
      new Response(JSON.stringify({ error: 'Bad origin' }), { status: 403 }) as never,
    );
    expect((await POST(postReq({ user_id: ROW.user_id }))).status).toBe(403);
    expect((await PATCH(patchReq({ status: 'suspended' }), ctx)).status).toBe(403);
  });
});
