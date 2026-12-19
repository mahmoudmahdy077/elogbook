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

const FUTURE = '2099-12-31T23:59:59.000Z';
const SAVED = {
  id: '11111111-1111-1111-1111-111111111111',
  title: 'Maintenance Sunday',
  body: 'Brief downtime at 02:00 UTC.',
  severity: 'warning',
  active: true,
  starts_at: '2026-12-15T10:00:00.000Z',
  expires_at: FUTURE,
  revision: 1,
  tenant_id: null as string | null,
};

function mockAdmin(opts: {
  rows?: unknown[];
  listError?: { message: string } | null;
  rpcData?: unknown;
  rpcError?: { message: string } | null;
} = {}) {
  const limit = vi.fn(async () => ({ data: opts.rows ?? [], error: opts.listError ?? null }));
  const order = vi.fn(() => ({ limit }));
  const select = vi.fn(() => ({ order }));
  const rpc = vi.fn(async () => ({ data: opts.rpcData ?? SAVED, error: opts.rpcError ?? null }));
  vi.mocked(createServiceRoleClient).mockReturnValue({
    rpc,
    from: vi.fn(() => ({ select })),
  } as never);
  return { rpc, select, limit };
}

function postReq(body: unknown) {
  return new Request('https://app.elogbook.dev/api/platform/announcements', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

describe('/api/platform/announcements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(validateOrigin).mockReturnValue(null);
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
  });

  it('denies non-platform callers on GET and POST', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    expect((await GET()).status).toBe(403);
    expect((await POST(postReq({ title: 'x', body: 'y' }))).status).toBe(403);
  });

  it('lists announcements for platform admin', async () => {
    const { limit } = mockAdmin({ rows: [SAVED] });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(limit).toHaveBeenCalledWith(50);
    const json = await res.json();
    expect(json.announcements).toHaveLength(1);
    expect(json.announcements[0].title).toBe('Maintenance Sunday');
    expect(json.announcements[0].expires_at).toBe(FUTURE);
    expect(json.announcements[0].tenant_id).toBeNull();
  });

  it('lists the target tenant id for platform admins', async () => {
    const tenantId = '22222222-2222-4222-8222-222222222222';
    mockAdmin({ rows: [{ ...SAVED, tenant_id: tenantId }] });
    const json = await (await GET()).json();
    expect(json.announcements[0].tenant_id).toBe(tenantId);
  });

  it('returns 500 when the list query fails', async () => {
    mockAdmin({ listError: { message: 'boom' } });
    expect((await GET()).status).toBe(500);
  });

  it('rejects invalid JSON and invalid input', async () => {
    mockAdmin();
    const badJson = new Request('https://app.elogbook.dev/api/platform/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: 'https://app.elogbook.dev' },
      body: '{not json',
    });
    expect((await POST(badJson)).status).toBe(400);
    expect((await POST(postReq({ title: '', body: 'x' }))).status).toBe(400);
    expect((await POST(postReq({ title: 'x', body: 'y', severity: 'panic' }))).status).toBe(400);
  });

  it('creates an announcement through the audited RPC', async () => {
    const { rpc } = mockAdmin();
    const res = await POST(
      postReq({
        title: ' Maintenance Sunday ',
        body: ' Brief downtime at 02:00 UTC. ',
        severity: 'warning',
        expires_at: FUTURE,
      }),
    );
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('save_platform_web_announcement', {
      p_id: null,
      p_title: 'Maintenance Sunday',
      p_body: 'Brief downtime at 02:00 UTC.',
      p_severity: 'warning',
      p_active: true,
      p_starts_at: null,
      p_expires_at: FUTURE,
      p_actor: 'u-operator',
      p_tenant_id: null,
    });
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.announcement.id).toBe(SAVED.id);
  });

  it('passes a tenant target through to the RPC and returns it', async () => {
    const tenantId = '22222222-2222-4222-8222-222222222222';
    const { rpc } = mockAdmin({ rpcData: { ...SAVED, tenant_id: tenantId } });
    const res = await POST(postReq({ title: 'x', body: 'y', tenant_id: tenantId }));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      'save_platform_web_announcement',
      expect.objectContaining({ p_tenant_id: tenantId }),
    );
    const json = await res.json();
    expect(json.announcement.tenant_id).toBe(tenantId);
  });

  it('rejects a malformed tenant id before calling the RPC', async () => {
    const { rpc } = mockAdmin();
    const res = await POST(postReq({ title: 'x', body: 'y', tenant_id: 'not-a-uuid' }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('maps unknown target tenant to 404', async () => {
    mockAdmin({ rpcError: { message: 'tenant not found' } });
    const res = await POST(
      postReq({
        title: 'x',
        body: 'y',
        tenant_id: '22222222-2222-4222-8222-222222222222',
      }),
    );
    expect(res.status).toBe(404);
  });

  it('maps missing update target to 404 and RPC errors to 500', async () => {
    mockAdmin({ rpcError: { message: 'announcement not found' } });
    const res = await POST(
      postReq({ id: '11111111-1111-1111-1111-111111111111', title: 'x', body: 'y' }),
    );
    expect(res.status).toBe(404);
    mockAdmin({ rpcError: { message: 'db down' } });
    const res2 = await POST(postReq({ title: 'x', body: 'y' }));
    expect(res2.status).toBe(500);
  });

  it('blocks cross-origin writes', async () => {
    mockAdmin();
    vi.mocked(validateOrigin).mockReturnValue(
      new Response(JSON.stringify({ error: 'Bad origin' }), { status: 403 }) as never,
    );
    const res = await POST(postReq({ title: 'x', body: 'y' }));
    expect(res.status).toBe(403);
  });
});
