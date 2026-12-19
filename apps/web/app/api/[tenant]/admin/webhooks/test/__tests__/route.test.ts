import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly _body: unknown;
    readonly headers: Headers;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this._body = body;
      this.headers = new Headers(init?.headers);
    }
    async json() { return this._body; }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
});

const mockValidateOrigin = vi.fn<(request: Request) => unknown>().mockReturnValue(null);
vi.mock('@/lib/csrf', () => ({
  validateOrigin: (request: Request) => mockValidateOrigin(request),
  defaultTrustedOrigins: () => ['https://app.elogbook.dev'],
}));

const mockCheckRateLimit = vi.fn().mockReturnValue({ allowed: true, retryAfter: 0 });
const mockRateLimitResponse = vi.fn((retryAfter: number) => ({
  status: 429,
  json: async () => ({ error: 'Too many requests', retryAfter }),
}));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: (key: string) => mockCheckRateLimit(key),
  rateLimitResponse: (retryAfter: number) => mockRateLimitResponse(retryAfter),
}));

const h = vi.hoisted(() => ({ testEndpoint: vi.fn() }));
vi.mock('@/lib/webhooks', () => ({
  testWebhookEndpoint: (...args: unknown[]) => h.testEndpoint(...args),
}));

const mockRequireTenantAdmin = vi.fn();
vi.mock('@/lib/supabase/require-admin', () => ({
  requireTenantAdmin: (...args: unknown[]) => mockRequireTenantAdmin(...args),
}));

const mockGetUser = vi.fn();
let planHasWebhooks = true;
const mockServerFrom = vi.fn((table: string) => {
  if (table === 'subscriptions') {
    return {
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({
              data: planHasWebhooks
                ? { subscription_plans: { features: { webhooks: true } } }
                : { subscription_plans: { features: {} } },
              error: null,
            }),
          }),
        }),
      }),
    };
  }
  throw new Error(`unexpected server table ${table}`);
});
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: () => Promise.resolve({ auth: { getUser: mockGetUser }, from: mockServerFrom }),
}));

const mockAdminFrom = vi.fn();
const mockAdminRpc = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: () => ({ from: mockAdminFrom, rpc: mockAdminRpc }),
}));

import { POST } from '../route';

const WEBHOOK_ID = '33333333-3333-4333-8333-333333333333';
const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function postReq(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/demo/admin/webhooks/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

function mockAdmin(opts: {
  webhook?: Record<string, unknown> | null;
  webhookError?: { message: string } | null;
  secret?: string | null;
} = {}) {
  const webhook = opts.webhook !== undefined ? opts.webhook : { url: 'https://example.org/hook?token=abc' };
  const select = vi.fn().mockReturnValue({
    eq: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: webhook,
          error: opts.webhookError ?? null,
        }),
      }),
    }),
  });
  const auditInsert = vi.fn().mockResolvedValue({ error: null });
  mockAdminFrom.mockImplementation((table: string) => {
    if (table === 'tenant_webhooks') return { select };
    if (table === 'audit_logs') return { insert: auditInsert };
    throw new Error(`unexpected table ${table}`);
  });
  const secret = opts.secret !== undefined ? opts.secret : 'decrypted-secret';
  mockAdminRpc.mockResolvedValue(
    secret === null
      ? { data: null, error: { message: 'rpc failed' } }
      : { data: secret, error: null },
  );
  return { select, auditInsert };
}

beforeEach(() => {
  vi.clearAllMocks();
  planHasWebhooks = true;
  mockValidateOrigin.mockReturnValue(null);
  mockCheckRateLimit.mockReturnValue({ allowed: true, retryAfter: 0 });
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mockRequireTenantAdmin.mockResolvedValue({
    ok: true,
    profile: { tenant_id: 'tenant-1' },
    user: { id: 'user-1' },
  });
  h.testEndpoint.mockResolvedValue({ ok: true, status: 200, body: 'OK' });
  mockAdmin();
});

describe('POST /api/[tenant]/admin/webhooks/test', () => {
  it('rejects an oversized body before touching auth', async () => {
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }, { 'content-length': String(70 * 1024) }), ctx);
    expect(res.status).toBe(413);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('returns 503 when the tenant plan lacks webhooks', async () => {
    planHasWebhooks = false;
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(503);
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('returns 401 without a session', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(401);
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limited', async () => {
    mockCheckRateLimit.mockReturnValue({ allowed: false, retryAfter: 30 });
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(429);
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('returns 403 when the caller is not a tenant admin', async () => {
    mockRequireTenantAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' });
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(403);
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('rejects invalid JSON and a missing webhook_id', async () => {
    expect((await POST(postReq('not-json'), ctx)).status).toBe(400);
    expect((await POST(postReq({}), ctx)).status).toBe(400);
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('returns 404 when the webhook is not in the caller tenant', async () => {
    mockAdmin({ webhook: null });
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(404);
    expect(mockAdminRpc).not.toHaveBeenCalled();
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('never selects the placeholder secret column', async () => {
    const { select } = mockAdmin();
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(200);
    expect(select).toHaveBeenCalledWith('url');
    expect(JSON.stringify(select.mock.calls)).not.toContain('secret');
  });

  it('fails honestly when the decrypted signing secret cannot be read', async () => {
    mockAdmin({ secret: null });
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain('Signing secret');
    expect(h.testEndpoint).not.toHaveBeenCalled();
  });

  it('sends the test signed with the decrypted secret and audits only the host', async () => {
    const { auditInsert } = mockAdmin();
    const res = await POST(postReq({ webhook_id: WEBHOOK_ID }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: 200, body: 'OK' });
    expect(mockAdminRpc).toHaveBeenCalledWith('get_tenant_webhook_secret', { p_webhook_id: WEBHOOK_ID });
    expect(h.testEndpoint).toHaveBeenCalledWith(
      'https://example.org/hook?token=abc',
      'decrypted-secret',
      'tenant-1',
    );
    expect(auditInsert).toHaveBeenCalledOnce();
    const audit = auditInsert.mock.calls[0][0] as Record<string, unknown>;
    expect(audit).toMatchObject({
      tenant_id: 'tenant-1',
      user_id: 'user-1',
      action: 'webhook_test',
      resource_type: 'tenant_webhooks',
      resource_id: WEBHOOK_ID,
    });
    expect(audit.changes).toEqual({ host: 'https://example.org' });
    expect(JSON.stringify(audit)).not.toContain('decrypted-secret');
    expect(JSON.stringify(audit)).not.toContain('token=abc');
  });
});
