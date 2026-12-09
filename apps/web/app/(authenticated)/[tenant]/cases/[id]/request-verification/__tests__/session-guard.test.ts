import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * CORE loop 6 — request-verification is an API route, so it does not sit behind
 * the tenant layout's getAuthContext. It must run the same session guard as the
 * other case APIs (account status, auth_epoch) and refuse a suspended tenant.
 */

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  tenantStatus: 'active' as string,
  inserted: [] as Record<string, unknown>[],
}));

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly _body: unknown;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this._body = body;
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
  checkRateLimit: async () => ({ allowed: true, retryAfter: 0 }),
  rateLimitResponse: () => ({ status: 429, json: async () => ({ error: 'Too many requests' }) }),
}));

vi.mock('@/lib/supabase/session-guard', () => ({
  enforceSessionEpoch: (...args: unknown[]) => h.guard(...args),
}));

function chain(row: unknown) {
  const c: Record<string, unknown> = {};
  const pass = () => c;
  c.select = pass; c.eq = pass; c.is = pass; c.in = pass; c.order = pass; c.limit = pass;
  c.single = async () => ({ data: row, error: null });
  c.maybeSingle = async () => ({ data: row, error: null });
  c.insert = (rows: Record<string, unknown>) => {
    h.inserted.push(rows);
    return { maybeSingle: async () => ({ data: null, error: null }) };
  };
  return c;
}

const CLIENT = {
  auth: { getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }) },
  from: (table: string) => {
    if (table === 'case_entries') {
      return chain({
        id: 'c-1',
        tenant_id: 't-1',
        resident_id: 'p-1',
        status: 'approved',
        deleted_at: null,
      });
    }
    if (table === 'profiles') return chain({ id: 'p-1', role: 'resident', full_name: 'Rita' });
    if (table === 'tenants') return chain({ status: h.tenantStatus });
    if (table === 'approval_requests') {
      return {
        select: () => {
          const c: Record<string, unknown> = {};
          const pass = () => c;
          c.eq = pass; c.limit = pass;
          c.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
          return c;
        },
        insert: (rows: Record<string, unknown>) => {
          h.inserted.push(rows);
          return { maybeSingle: async () => ({ data: null, error: null }) };
        },
      };
    }
    return chain(null);
  },
};

const ADMIN = {
  from: () => {
    const c: Record<string, unknown> = {};
    const pass = () => c;
    c.select = pass; c.eq = pass; c.in = pass; c.limit = pass;
    c.then = (resolve: (v: unknown) => void) => resolve({ data: [{ id: 'p-sup' }], error: null });
    return c;
  },
};

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: async () => CLIENT }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: () => ADMIN }));

import { POST } from '../route';

function request() {
  return new Request('https://app.elogbook.dev/demo/cases/c-1/request-verification', {
    method: 'POST',
    headers: { Origin: 'https://app.elogbook.dev' },
  });
}

describe('POST request-verification — session and tenant guard', () => {
  beforeEach(() => {
    h.guard.mockReset();
    h.inserted.length = 0;
    h.tenantStatus = 'active';
  });

  it('refuses when the session guard rejects a deactivated or stale-epoch caller', async () => {
    h.guard.mockResolvedValueOnce({
      status: 401,
      json: async () => ({ error: 'Session is no longer valid' }),
    });

    const res = await POST(request(), { params: Promise.resolve({ tenant: 'demo', id: 'c-1' }) });

    expect(res.status).toBe(401);
    expect(h.guard).toHaveBeenCalled();
    expect(h.inserted).toHaveLength(0);
  });

  it('refuses when the case tenant is suspended', async () => {
    h.guard.mockResolvedValueOnce(null);
    h.tenantStatus = 'suspended';

    const res = await POST(request(), { params: Promise.resolve({ tenant: 'demo', id: 'c-1' }) });

    expect(res.status).toBe(403);
    expect(h.inserted).toHaveLength(0);
  });
});
