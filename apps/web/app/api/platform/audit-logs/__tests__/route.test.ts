import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly body: unknown;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this.body = body;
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

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { GET } from '../route';

const OPERATOR = { ok: true, user: { id: 'u-operator' } };
const DENIED = { ok: false, error: 'Platform access required', status: 403 };
const ROW = {
  id: '22222222-2222-4222-8222-222222222222',
  actor_user_id: '11111111-1111-4111-8111-111111111111',
  action: 'tenant_status_change',
  resource_type: 'tenants',
  resource_id: 'tenant-1',
  before_state: { status: 'active' },
  after_state: { status: 'suspended' },
  metadata: null,
  created_at: '2026-12-17T10:00:00.000Z',
};

function mockAdmin(
  rows: unknown[],
  error: { message: string } | null = null,
  captured?: {
    eq?: ReturnType<typeof vi.fn>;
    gte?: ReturnType<typeof vi.fn>;
    lte?: ReturnType<typeof vi.fn>;
    range?: ReturnType<typeof vi.fn>;
  },
) {
  const range = vi.fn(async () => ({ data: rows, error }));
  const order2 = vi.fn(() => ({ range }));
  const order1 = vi.fn(() => ({ order: order2 }));
  const lte = vi.fn(() => ({ order: order1 }));
  const gte = vi.fn(() => ({ lte, order: order1 }));
  const eq = vi.fn(() => ({ eq, gte, lte, order: order1 }));
  if (captured) {
    captured.eq = eq;
    captured.gte = gte;
    captured.lte = lte;
    captured.range = range;
  }
  const select = vi.fn(() => ({ eq, gte, lte, order: order1 }));
  const from = vi.fn(() => ({ select }));
  vi.mocked(createServiceRoleClient).mockReturnValue({ from } as never);
}

describe('GET /api/platform/audit-logs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR as never);
  });

  it('denies non-platform callers before touching the table', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED as never);
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/audit-logs'));
    expect(res.status).toBe(403);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns parsed audit entries', async () => {
    mockAdmin([ROW, { bad: true }]);
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/audit-logs'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0].action).toBe('tenant_status_change');
  });

  it('rejects an invalid action filter', async () => {
    const res = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs?action=DROP%20TABLE'),
    );
    expect(res.status).toBe(400);
  });

  it('passes a valid action filter and page to the query', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn>; range?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([], null, captured);
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs?action=tenant_status_change&limit=10&page=3',
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ entries: [], page: 3, limit: 10, hasNext: false });
    expect(captured.eq).toHaveBeenCalledWith('action', 'tenant_status_change');
    expect(captured.range).toHaveBeenCalledWith(20, 30);
  });

  it('reports hasNext when an extra row comes back', async () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      ...ROW,
      id: `22222222-2222-4222-8222-22222222222${i}`,
    }));
    mockAdmin(rows);
    const res = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs?limit=5'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.entries).toHaveLength(5);
    expect(body.hasNext).toBe(true);
  });

  it('passes inclusive UTC day bounds for date-only from/to filters', async () => {
    const captured: {
      gte?: ReturnType<typeof vi.fn>;
      lte?: ReturnType<typeof vi.fn>;
      range?: ReturnType<typeof vi.fn>;
    } = {};
    mockAdmin([], null, captured);
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs?from=2026-12-17&to=2026-12-18&limit=10',
      ),
    );
    expect(res.status).toBe(200);
    expect(captured.gte).toHaveBeenCalledWith('created_at', '2026-12-17T00:00:00.000Z');
    expect(captured.lte).toHaveBeenCalledWith('created_at', '2026-12-18T23:59:59.999Z');
    expect(captured.range).toHaveBeenCalledWith(0, 10);
  });

  it('rejects malformed or inverted date ranges before querying', async () => {
    const res1 = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs?from=2026-02-31'),
    );
    expect(res1.status).toBe(400);
    const res2 = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs?from=2026-12-19&to=2026-12-18',
      ),
    );
    expect(res2.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('returns 500 on a database error', async () => {
    mockAdmin([], { message: 'boom' });
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/audit-logs'));
    expect(res.status).toBe(500);
  });

  it('rejects an invalid resource filter before querying', async () => {
    const res = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs?resource_type=DROP%20TABLE'),
    );
    expect(res.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('rejects an invalid actor filter before querying', async () => {
    const res = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs?actor_user_id=not-a-uuid'),
    );
    expect(res.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('passes a valid actor filter to the query', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn>; range?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([], null, captured);
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs?actor_user_id=11111111-1111-4111-8111-111111111111&limit=10',
      ),
    );
    expect(res.status).toBe(200);
    expect(captured.eq).toHaveBeenCalledWith(
      'actor_user_id',
      '11111111-1111-4111-8111-111111111111',
    );
    expect(captured.range).toHaveBeenCalledWith(0, 10);
  });

  it('passes a valid resource filter to the query', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn>; range?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([], null, captured);
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs?action=tenant_status_change&resource_type=tenants&limit=10',
      ),
    );
    expect(res.status).toBe(200);
    expect(captured.eq).toHaveBeenCalledWith('action', 'tenant_status_change');
    expect(captured.eq).toHaveBeenCalledWith('resource_type', 'tenants');
    expect(captured.range).toHaveBeenCalledWith(0, 10);
  });
});
