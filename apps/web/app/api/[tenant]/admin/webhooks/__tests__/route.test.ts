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

vi.mock('@/lib/csrf', () => ({
  validateOrigin: () => null,
  defaultTrustedOrigins: () => ['https://app.elogbook.dev'],
}));

vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true, retryAfter: 0 }),
  rateLimitResponse: vi.fn(),
}));

vi.mock('@/lib/webhook-url-guard', () => ({
  assertSafeWebhookUrl: vi.fn().mockResolvedValue(undefined),
}));

const mockRequireTenantAdmin = vi.fn();
vi.mock('@/lib/supabase/require-admin', () => ({
  requireTenantAdmin: (...args: unknown[]) => mockRequireTenantAdmin(...args),
}));

let planFeatures: Record<string, unknown> | null = null;
const mockServerFrom = vi.fn();
const mockServerSupabase = {
  from: (...args: unknown[]) => mockServerFrom(...args),
  rpc: vi.fn(),
};
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: () => Promise.resolve(mockServerSupabase),
}));

const mockAdminFrom = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: () => ({ from: mockAdminFrom }),
}));

import { DELETE, POST, PUT } from '../route';

const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function jsonReq(method: string, url: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

function makeServerFrom() {
  mockServerFrom.mockImplementation((table: string) => {
    if (table === 'subscriptions') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({
                data: planFeatures ? { subscription_plans: { features: planFeatures } } : null,
                error: null,
              }),
            }),
          }),
        }),
      };
    }
    if (table === 'tenant_webhooks') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { id: 'wh-1' }, error: null }),
            }),
          }),
        }),
      };
    }
    return {};
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  planFeatures = null;
  mockRequireTenantAdmin.mockResolvedValue({
    ok: true,
    profile: { tenant_id: 'tenant-1' },
    user: { id: 'user-1' },
  });
  makeServerFrom();
  mockAdminFrom.mockImplementation((table: string) => {
    if (table === 'tenant_webhooks') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { id: 'wh-1' }, error: null }),
            }),
          }),
        }),
        delete: () => ({
          eq: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        }),
      };
    }
    if (table === 'audit_logs') {
      return { insert: () => Promise.resolve({ error: null }) };
    }
    return {};
  });
});

describe('webhooks admin route plan gate', () => {
  it('POST returns 503 when the tenant plan lacks webhooks and never touches storage', async () => {
    const res = await POST(
      jsonReq('POST', 'http://localhost/api/demo/admin/webhooks', {
        url: 'https://example.org/hook',
        events: ['case.created'],
        secret: 'super-secret-value',
      }),
      ctx,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Not available on your plan' });
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  it('PUT returns 503 when the tenant plan lacks webhooks and never touches storage', async () => {
    const res = await PUT(
      jsonReq('PUT', 'http://localhost/api/demo/admin/webhooks', {
        id: 'wh-1',
        description: 'updated',
      }),
      ctx,
    );
    expect(res.status).toBe(503);
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  it('DELETE returns 503 when the tenant plan lacks webhooks and never touches storage', async () => {
    const res = await DELETE(
      jsonReq('DELETE', 'http://localhost/api/demo/admin/webhooks?id=wh-1'),
      ctx,
    );
    expect(res.status).toBe(503);
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  it('DELETE succeeds when the tenant plan includes webhooks', async () => {
    planFeatures = { webhooks: true };
    const res = await DELETE(
      jsonReq('DELETE', 'http://localhost/api/demo/admin/webhooks?id=wh-1'),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });
});
