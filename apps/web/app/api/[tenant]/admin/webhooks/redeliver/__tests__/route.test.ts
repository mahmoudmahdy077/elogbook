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

const h = vi.hoisted(() => ({ redeliver: vi.fn() }));
vi.mock('@/lib/webhooks', () => ({
  redeliverWebhookPayload: (...args: unknown[]) => h.redeliver(...args),
}));

const mockRequireTenantAdmin = vi.fn();
vi.mock('@/lib/supabase/require-admin', () => ({
  requireTenantAdmin: (...args: unknown[]) => mockRequireTenantAdmin(...args),
}));

const mockServerFrom = vi.fn();
const mockServerSupabase = {
  from: mockServerFrom,
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
};
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: () => Promise.resolve(mockServerSupabase),
}));

const mockAdminFrom = vi.fn();
const mockAdminRpc = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: () => ({ from: mockAdminFrom, rpc: mockAdminRpc }),
}));

import { POST } from '../route';

const DELIVERY_ID = '11111111-1111-4111-8111-111111111111';
const WEBHOOK_ID = '33333333-3333-4333-8333-333333333333';
const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function postReq(body: unknown) {
  return new Request('http://localhost/api/demo/admin/webhooks/redeliver', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

function subscriptionQuery(features: Record<string, unknown> | null = { webhooks: true }) {
  return {
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: features ? { subscription_plans: { features } } : null,
            error: null,
          }),
        }),
      }),
    }),
  };
}

function eqEqSingle(row: Record<string, unknown> | null, error: unknown = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: row, error });
  return {
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ maybeSingle }),
      }),
    }),
  };
}

const deliveryRow = {
  id: DELIVERY_ID,
  webhook_id: WEBHOOK_ID,
  event_type: 'case.approved',
  event_id: 'evt-1',
  request_body: '{"event_type":"case.approved","event_id":"evt-1"}',
};
const webhookRow = { id: WEBHOOK_ID, url: 'https://example.org/hook', is_active: true };

function mockAdmin(overrides: {
  delivery?: Record<string, unknown> | null;
  webhook?: Record<string, unknown> | null;
  secret?: string | null;
} = {}) {
  const delivery = overrides.delivery !== undefined ? overrides.delivery : deliveryRow;
  const webhook = overrides.webhook !== undefined ? overrides.webhook : webhookRow;
  const secret = overrides.secret !== undefined ? overrides.secret : 'tenant-secret';
  const auditInsert = vi.fn().mockResolvedValue({ error: null });
  const retryInsert = vi.fn().mockReturnValue({ maybeSingle: vi.fn().mockResolvedValue({ error: null }) });
  const deliveryInsertSingle = vi.fn().mockResolvedValue({ data: { id: 'new-attempt-1' }, error: null });
  const deliveryInsert = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({ maybeSingle: deliveryInsertSingle }),
  });

  mockAdminFrom.mockImplementation((table: string) => {
    if (table === 'tenant_webhook_deliveries') {
      return {
        select: eqEqSingle(delivery).select,
        insert: deliveryInsert,
      };
    }
    if (table === 'tenant_webhooks') return eqEqSingle(webhook);
    if (table === 'webhook_retry_queue') return { insert: retryInsert };
    if (table === 'audit_logs') return { insert: auditInsert };
    throw new Error(`unexpected table ${table}`);
  });
  mockAdminRpc.mockResolvedValue(
    secret === null
      ? { data: null, error: { message: 'missing secret' } }
      : { data: secret, error: null },
  );
  return { auditInsert, retryInsert, deliveryInsert };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockValidateOrigin.mockReturnValue(null);
  mockCheckRateLimit.mockReturnValue({ allowed: true, retryAfter: 0 });
  mockServerFrom.mockImplementation((table: string) => {
    if (table === 'subscriptions') return subscriptionQuery();
    throw new Error(`unexpected server table ${table}`);
  });
  mockRequireTenantAdmin.mockResolvedValue({
    ok: true,
    profile: { tenant_id: 'tenant-1' },
    user: { id: 'user-1' },
  });
  h.redeliver.mockResolvedValue({ ok: true, status: 200, body: 'OK' });
  mockAdmin();
});

describe('POST /api/[tenant]/admin/webhooks/redeliver', () => {
  it('rejects a malformed delivery id', async () => {
    const res = await POST(postReq({ delivery_id: 'nope' }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('delivery_id');
  });

  it('returns 403 when the caller is not a tenant admin', async () => {
    mockRequireTenantAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' });
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(403);
    expect(h.redeliver).not.toHaveBeenCalled();
  });

  it('returns 503 when webhooks are not enabled on the plan', async () => {
    mockServerFrom.mockImplementation(() => subscriptionQuery({}));
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(503);
    expect(h.redeliver).not.toHaveBeenCalled();
  });

  it('returns 404 when the delivery is not in the caller tenant', async () => {
    mockAdmin({ delivery: null });
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(404);
    expect(h.redeliver).not.toHaveBeenCalled();
  });

  it('refuses to redeliver a blank or truncated stored payload', async () => {
    mockAdmin({ delivery: { ...deliveryRow, request_body: 'x'.repeat(8000) } });
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('truncated');
    expect(h.redeliver).not.toHaveBeenCalled();
  });

  it('returns 409 when the target webhook is disabled', async () => {
    mockAdmin({ webhook: { ...webhookRow, is_active: false } });
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('disabled');
    expect(h.redeliver).not.toHaveBeenCalled();
  });

  it('fails honestly when the signing secret cannot be read', async () => {
    mockAdmin({ secret: null });
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain('Signing secret');
    expect(h.redeliver).not.toHaveBeenCalled();
  });

  it('redelivers with the stored body, records a new attempt and audits it', async () => {
    const { auditInsert, deliveryInsert } = mockAdmin();
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, status: 200, body: 'OK', attempt_id: 'new-attempt-1' });
    expect(mockAdminRpc).toHaveBeenCalledWith('get_tenant_webhook_secret', { p_webhook_id: WEBHOOK_ID });
    expect(h.redeliver).toHaveBeenCalledWith(
      expect.objectContaining({
        url: webhookRow.url,
        secret: 'tenant-secret',
        body: deliveryRow.request_body,
        eventType: 'case.approved',
        eventId: 'evt-1',
      }),
    );
    expect(deliveryInsert).toHaveBeenCalledOnce();
    const attempt = deliveryInsert.mock.calls[0][0] as Record<string, unknown>;
    expect(attempt).toMatchObject({
      webhook_id: WEBHOOK_ID,
      tenant_id: 'tenant-1',
      event_type: 'case.approved',
      event_id: 'evt-1',
      status_code: 200,
      succeeded: true,
    });
    expect(auditInsert).toHaveBeenCalledOnce();
    const audit = auditInsert.mock.calls[0][0] as Record<string, unknown>;
    expect(audit).toMatchObject({
      tenant_id: 'tenant-1',
      user_id: 'user-1',
      action: 'webhook_redeliver',
      resource_type: 'tenant_webhooks',
      resource_id: WEBHOOK_ID,
    });
    expect(JSON.stringify(audit)).not.toContain('tenant-secret');
  });

  it('records a failed redelivery attempt and queues a retry', async () => {
    h.redeliver.mockResolvedValue({ ok: false, status: 500, body: 'boom' });
    const { auditInsert, retryInsert } = mockAdmin();
    const res = await POST(postReq({ delivery_id: DELIVERY_ID }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, status: 500, body: 'boom' });
    expect(retryInsert).toHaveBeenCalledOnce();
    expect(auditInsert).toHaveBeenCalledOnce();
  });
});
