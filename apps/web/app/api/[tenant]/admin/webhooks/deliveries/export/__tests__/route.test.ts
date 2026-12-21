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
    async text() { return String(this._body ?? ''); }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
});

const mockRequireTenantAdmin = vi.fn();
vi.mock('@/lib/supabase/require-admin', () => ({
  requireTenantAdmin: (...args: unknown[]) => mockRequireTenantAdmin(...args),
}));

const mockServerFrom = vi.fn();
const mockServerSupabase = {
  from: (...args: unknown[]) => mockServerFrom(...args),
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
};
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: () => Promise.resolve(mockServerSupabase),
}));

const mockAdminFrom = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: () => ({ from: mockAdminFrom }),
}));

import { GET } from '../route';

const WH = '33333333-3333-4333-8333-333333333333';
const OTHER_WH = '44444444-4444-4444-8444-444444444444';
const DELIVERY_ID = '11111111-1111-4111-8111-111111111111';
const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function req(query = '') {
  return new Request(`http://localhost/api/demo/admin/webhooks/deliveries/export${query}`, {
    method: 'GET',
  }) as unknown as Parameters<typeof GET>[0];
}

function planQuery(features: Record<string, unknown> | null = { webhooks: true }) {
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

function deliveryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: DELIVERY_ID,
    webhook_id: WH,
    event_type: 'case.approved',
    status_code: 200,
    succeeded: true,
    attempted_at: '2026-12-18T01:00:00.000Z',
    completed_at: '2026-12-18T01:00:01.000Z',
    response_body: '{"ok":true}',
    request_body: '{"secret":"request-secret"}',
    ...overrides,
  };
}

interface Captured {
  eq: Array<[string, unknown]>;
  not: Array<[string, string, unknown]>;
  gte: Array<[string, unknown]>;
  lte: Array<[string, unknown]>;
  order: Array<[string, unknown]>;
  limit: Array<unknown>;
  selects: string[];
}

function mockAdmin(options: {
  deliveries?: unknown[];
  deliveriesError?: { message: string } | null;
  webhooks?: Array<Record<string, unknown>>;
  captured?: Captured;
} = {}) {
  const deliveries = options.deliveries ?? [deliveryRow()];
  const webhooks = options.webhooks ?? [{ id: WH, description: 'Slack notifications' }];
  const captured = options.captured ?? {
    eq: [], not: [], gte: [], lte: [], order: [], limit: [], selects: [],
  };

  mockAdminFrom.mockImplementation((table: string) => {
    if (table === 'tenant_webhooks') {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn((cols: string) => { captured.selects.push(`webhooks:${cols}`); return chain; });
      chain.eq = vi.fn((col: string, value: unknown) => { captured.eq.push([`webhooks.${col}`, value]); return chain; });
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: webhooks, error: null });
      return chain;
    }
    if (table === 'tenant_webhook_deliveries') {
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn((cols: string) => { captured.selects.push(`deliveries:${cols}`); return chain; });
      chain.eq = vi.fn((col: string, value: unknown) => { captured.eq.push([col, value]); return chain; });
      chain.not = vi.fn((col: string, op: string, value: unknown) => { captured.not.push([col, op, value]); return chain; });
      chain.gte = vi.fn((col: string, value: unknown) => { captured.gte.push([col, value]); return chain; });
      chain.lte = vi.fn((col: string, value: unknown) => { captured.lte.push([col, value]); return chain; });
      chain.order = vi.fn((col: string, opts: unknown) => { captured.order.push([col, opts]); return chain; });
      chain.limit = vi.fn((n: unknown) => {
        captured.limit.push(n);
        return Promise.resolve({ data: deliveries, error: options.deliveriesError ?? null });
      });
      return chain;
    }
    throw new Error(`unexpected admin table ${table}`);
  });

  return captured;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockServerFrom.mockImplementation((table: string) => {
    if (table === 'subscriptions') return planQuery();
    throw new Error(`unexpected server table ${table}`);
  });
  mockRequireTenantAdmin.mockResolvedValue({
    ok: true,
    profile: { tenant_id: 'tenant-1' },
    user: { id: 'user-1' },
  });
  mockAdmin();
});

describe('GET /api/[tenant]/admin/webhooks/deliveries/export', () => {
  it('returns 403 when the caller is not a tenant admin and never queries deliveries', async () => {
    mockRequireTenantAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' });
    const res = await GET(req(), ctx);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Forbidden');
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  it('returns 503 when webhooks are not enabled on the plan', async () => {
    mockServerFrom.mockImplementation(() => planQuery({}));
    const res = await GET(req(), ctx);
    expect(res.status).toBe(503);
    expect(mockAdminFrom).not.toHaveBeenCalled();
  });

  it('exports tenant-scoped CSV with safe headers and no extra fields', async () => {
    const captured = mockAdmin();
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="[^"]+\.csv"$/);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Export-Row-Limit')).toBe('5000');
    expect(res.headers.get('X-Export-Truncated')).toBe('false');

    expect(captured.eq).toContainEqual(['tenant_id', 'tenant-1']);
    expect(captured.eq).toContainEqual(['webhooks.tenant_id', 'tenant-1']);
    expect(captured.order).toEqual([
      ['attempted_at', { ascending: false }],
      ['id', { ascending: false }],
    ]);
    expect(captured.limit).toEqual([5001]);
    const deliverySelect = captured.selects.find((s) => s.startsWith('deliveries:'));
    expect(deliverySelect).toBeTruthy();
    expect(deliverySelect).not.toContain('request_body');

    const text = await res.text();
    const lines = text.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'attempted_at,completed_at,event_type,webhook_id,webhook_name,result,succeeded,http_status,duration_ms,response_excerpt',
    );
    expect(lines[1]).toContain(`2026-12-18T01:00:00.000Z,2026-12-18T01:00:01.000Z,case.approved,${WH},Slack notifications,Delivered (200),true,200,1000`);
    expect(text).not.toContain('request-secret');
  });

  it('applies webhook, result, event and inclusive UTC date filters before fetching', async () => {
    const captured = mockAdmin();
    const res = await GET(
      req(
        `?webhook=${WH}&result=failed&event=case.approved&from=2026-12-01&to=2026-12-18&tenant_id=attacker&tenant=attacker`,
      ),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(captured.eq).toContainEqual(['tenant_id', 'tenant-1']);
    expect(captured.eq).not.toContainEqual(['tenant_id', 'attacker']);
    expect(captured.eq).toContainEqual(['webhook_id', WH]);
    expect(captured.eq).toContainEqual(['succeeded', false]);
    expect(captured.eq).toContainEqual(['event_type', 'case.approved']);
    expect(captured.gte).toEqual([['attempted_at', '2026-12-01T00:00:00.000Z']]);
    expect(captured.lte).toEqual([['attempted_at', '2026-12-18T23:59:59.999Z']]);
  });

  it('filters deleted webhooks with .not(in known tenant webhook ids)', async () => {
    const captured = mockAdmin({
      webhooks: [{ id: WH, description: 'A' }, { id: OTHER_WH, description: 'B' }],
      deliveries: [deliveryRow({ webhook_id: '55555555-5555-4555-8555-555555555555' })],
    });
    const res = await GET(req('?webhook=__deleted__'), ctx);
    expect(res.status).toBe(200);
    expect(captured.eq).not.toContainEqual(['webhook_id', '__deleted__']);
    expect(captured.not).toEqual([['webhook_id', 'in', `(${WH},${OTHER_WH})`]]);
    const text = await res.text();
    expect(text).toContain('Deleted webhook');
  });

  it('caps at 5000 rows and signals truncation honestly', async () => {
    const rows = Array.from({ length: 5001 }, (_, i) =>
      deliveryRow({
        id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
        attempted_at: '2026-12-18T01:00:00.000Z',
      }),
    );
    mockAdmin({ deliveries: rows });
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Export-Truncated')).toBe('true');
    const text = await res.text();
    expect(text.trimEnd().split('\n')).toHaveLength(5001); // header + 5000 rows
  });

  it('does not flag truncation when exactly the cap is returned', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) =>
      deliveryRow({
        id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
      }),
    );
    mockAdmin({ deliveries: rows });
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Export-Truncated')).toBe('false');
    expect((await res.text()).trimEnd().split('\n')).toHaveLength(5001);
  });

  it('skips malformed rows and returns 500 when the query fails', async () => {
    mockAdmin({ deliveries: [deliveryRow(), { id: 'bad' }] });
    let res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect((await res.text()).trimEnd().split('\n')).toHaveLength(2);

    mockAdmin({ deliveries: [], deliveriesError: { message: 'permission denied' } });
    res = await GET(req(), ctx);
    expect(res.status).toBe(500);
    expect(res.headers.get('Content-Type') ?? '').not.toContain('text/csv');
  });
});
