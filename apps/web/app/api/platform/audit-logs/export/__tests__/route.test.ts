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
    async text() {
      return String(this.body ?? '');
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
  resource_id: 'tenant,1',
  before_state: { status: 'active' },
  after_state: { status: 'suspended' },
  metadata: { note: 'a "quoted" reason' },
  created_at: '2026-12-17T10:00:00.000Z',
};

function mockAdmin(
  rows: unknown[],
  error: { message: string } | null = null,
  captured?: {
    eq?: ReturnType<typeof vi.fn>;
    gte?: ReturnType<typeof vi.fn>;
    lte?: ReturnType<typeof vi.fn>;
    limit?: ReturnType<typeof vi.fn>;
  },
) {
  const limit = vi.fn(async () => ({ data: rows, error }));
  const order2 = vi.fn(() => ({ limit }));
  const order1 = vi.fn(() => ({ order: order2 }));
  const lte = vi.fn(() => ({ order: order1 }));
  const gte = vi.fn(() => ({ lte, order: order1 }));
  const eq = vi.fn(() => ({ eq, gte, lte, order: order1 }));
  if (captured) {
    captured.eq = eq;
    captured.gte = gte;
    captured.lte = lte;
    captured.limit = limit;
  }
  const select = vi.fn(() => ({ eq, gte, lte, order: order1 }));
  const from = vi.fn(() => ({ select }));
  vi.mocked(createServiceRoleClient).mockReturnValue({ from } as never);
}

describe('GET /api/platform/audit-logs/export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR as never);
  });

  it('denies non-platform callers before touching the table', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED as never);
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/audit-logs/export'));
    expect(res.status).toBe(403);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('rejects an invalid action filter before querying', async () => {
    const res = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs/export?action=DROP%20TABLE'),
    );
    expect(res.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('rejects an inverted date range with 400', async () => {
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs/export?from=2026-12-20&to=2026-12-19',
      ),
    );
    expect(res.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('applies action and inclusive UTC date filters and returns escaped CSV', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn>; gte?: ReturnType<typeof vi.fn>; lte?: ReturnType<typeof vi.fn>; limit?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([ROW, { bad: true }], null, captured);

    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs/export?action=tenant_status_change&from=2026-12-17&to=2026-12-17',
      ),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/csv');
    expect(res.headers.get('Content-Disposition')).toContain('attachment');
    expect(captured.eq).toHaveBeenCalledWith('action', 'tenant_status_change');
    expect(captured.gte).toHaveBeenCalledWith('created_at', '2026-12-17T00:00:00.000Z');
    expect(captured.lte).toHaveBeenCalledWith('created_at', '2026-12-17T23:59:59.999Z');
    expect(captured.limit).toHaveBeenCalledWith(10000);

    const text = await res.text();
    expect(text.split('\n')[0]).toBe('created_at,action,actor_user_id,resource_type,resource_id,metadata');
    expect(text).toContain('2026-12-17T10:00:00.000Z,tenant_status_change,11111111-1111-4111-8111-111111111111,tenants,"tenant,1"');
    expect(text).toContain('"{""note"":""a \\""quoted\\"" reason""}"');
    expect(text).not.toContain('bad');
  });

  it('returns a 500 when the table query fails', async () => {
    mockAdmin([], { message: 'permission denied' });
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/audit-logs/export'));
    expect(res.status).toBe(500);
  });

  it('rejects an invalid resource filter before querying', async () => {
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs/export?resource_type=DROP%20TABLE',
      ),
    );
    expect(res.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('rejects an invalid actor filter before querying', async () => {
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs/export?actor_user_id=not-a-uuid',
      ),
    );
    expect(res.status).toBe(400);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('applies the actor filter to the export query', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn>; limit?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([ROW], null, captured);
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs/export?actor_user_id=11111111-1111-4111-8111-111111111111',
      ),
    );
    expect(res.status).toBe(200);
    expect(captured.eq).toHaveBeenCalledWith(
      'actor_user_id',
      '11111111-1111-4111-8111-111111111111',
    );
    expect(captured.limit).toHaveBeenCalledWith(10000);
  });

  it('applies the resource filter to the export query', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn>; limit?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([ROW], null, captured);
    const res = await GET(
      new Request(
        'https://app.elogbook.dev/api/platform/audit-logs/export?resource_type=tenants',
      ),
    );
    expect(res.status).toBe(200);
    expect(captured.eq).toHaveBeenCalledWith('resource_type', 'tenants');
    expect(captured.limit).toHaveBeenCalledWith(10000);
  });
});
