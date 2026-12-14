import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly body: unknown;
    readonly headers: Headers;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this.body = body;
      this.headers = new Headers(init?.headers);
    }
    async json() {
      return this.body;
    }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
});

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

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin } from '@/lib/csrf';
import { GET, POST } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'u-operator' } } as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

const RPC_STATE = { mode: 'full', message: 'Upgrading', expires_at: null, revision: 5 };
const FUTURE_EXPIRY = '2099-12-31T23:59:59.000Z';

function mockAdmin(opts: { rpcError?: { message: string } | null; row?: unknown; rowError?: unknown } = {}) {
  const rpc = vi.fn(async () => ({ data: opts.row ?? RPC_STATE, error: opts.rpcError ?? null }));
  const maybeSingle = vi.fn(async () => ({
    data: opts.row ?? null,
    error: opts.rowError ?? null,
  }));
  const select = vi.fn(() => ({
    eq: vi.fn(() => ({ maybeSingle })),
  }));
  vi.mocked(createServiceRoleClient).mockReturnValue({
    rpc,
    from: vi.fn(() => ({ select })),
  } as never);
  return { rpc, select, maybeSingle };
}

function postReq(body: unknown) {
  return new Request('https://app.elogbook.dev/api/platform/maintenance', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

describe('/api/platform/maintenance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(validateOrigin).mockReturnValue(null);
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
  });

  it('denies non-platform callers on GET and POST', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const getRes = await GET();
    expect(getRes.status).toBe(403);
    const postRes = await POST(postReq({ mode: 'full' }));
    expect(postRes.status).toBe(403);
  });

  it('returns the current configuration from GET', async () => {
    const { maybeSingle } = mockAdmin({
      row: {
        mode: 'read_only',
        message: 'Nightly import',
        expires_at: FUTURE_EXPIRY,
        revision: 3,
        updated_at: '2026-12-14T10:00:00.000Z',
        updated_by: 'u-operator',
      },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.config).toMatchObject({
      mode: 'read_only',
      message: 'Nightly import',
      revision: 3,
    });
    expect(maybeSingle).toHaveBeenCalledOnce();
  });

  it('rejects an invalid mode, long message or past expiry without calling the RPC', async () => {
    const { rpc } = mockAdmin();
    expect((await POST(postReq({ mode: 'pause' }))).status).toBe(400);
    expect((await POST(postReq({ mode: 'full', message: 'x'.repeat(501) }))).status).toBe(400);
    expect(
      (await POST(postReq({ mode: 'full', expires_at: '2020-01-01T00:00:00.000Z' }))).status,
    ).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a cross-origin POST before touching state', async () => {
    const { rpc } = mockAdmin();
    vi.mocked(validateOrigin).mockReturnValue(
      new Response(JSON.stringify({ error: 'Origin not allowed' }), { status: 403 }) as never,
    );
    const res = await POST(postReq({ mode: 'full' }));
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sets full mode through the audited RPC with the operator as actor', async () => {
    const { rpc } = mockAdmin();
    const res = await POST(
      postReq({
        mode: 'full',
        message: '  Upgrading  ',
        expires_at: FUTURE_EXPIRY,
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.config).toMatchObject({ mode: 'full', revision: 5 });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('set_platform_web_maintenance', {
      p_mode: 'full',
      p_message: 'Upgrading',
      p_expires_at: FUTURE_EXPIRY,
      p_actor: 'u-operator',
    });
  });

  it('turning maintenance off clears the message and expiry', async () => {
    const { rpc } = mockAdmin({ row: { mode: 'off', message: null, expires_at: null, revision: 6 } });
    const res = await POST(postReq({ mode: 'off', message: 'stale', expires_at: null }));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('set_platform_web_maintenance', {
      p_mode: 'off',
      p_message: null,
      p_expires_at: null,
      p_actor: 'u-operator',
    });
  });

  it('fails closed when the audited RPC fails', async () => {
    const { rpc } = mockAdmin({ rpcError: { message: 'audit insert failed' } });
    const res = await POST(postReq({ mode: 'full', message: 'Upgrading' }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/audit insert failed/);
    expect(rpc).toHaveBeenCalledOnce();
  });
});
