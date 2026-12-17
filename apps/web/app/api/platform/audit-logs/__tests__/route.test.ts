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

function mockAdmin(rows: unknown[], error: { message: string } | null = null, captured?: { eq?: ReturnType<typeof vi.fn> }) {
  const limit = vi.fn(async () => ({ data: rows, error }));
  const order = vi.fn(() => ({ limit }));
  const eq = vi.fn(() => ({ order }));
  if (captured) captured.eq = eq;
  const select = vi.fn(() => ({ eq, order }));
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

  it('passes a valid action filter to the query', async () => {
    const captured: { eq?: ReturnType<typeof vi.fn> } = {};
    mockAdmin([], null, captured);
    const res = await GET(
      new Request('https://app.elogbook.dev/api/platform/audit-logs?action=tenant_status_change'),
    );
    expect(res.status).toBe(200);
    expect(captured.eq).toHaveBeenCalledWith('action', 'tenant_status_change');
  });

  it('returns 500 on a database error', async () => {
    mockAdmin([], { message: 'boom' });
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/audit-logs'));
    expect(res.status).toBe(500);
  });
});
