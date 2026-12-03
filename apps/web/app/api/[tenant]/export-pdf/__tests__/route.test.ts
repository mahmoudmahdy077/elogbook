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
    async arrayBuffer() { return new ArrayBuffer(4); }
    static json(body: unknown, init?: ResponseInit) { return new MockNextResponse(body, init); }
  }
  return { NextResponse: MockNextResponse };
});

const mockSupabase = {
  auth: {
    getUser: vi.fn(),
    getSession: vi.fn(),
  },
  from: vi.fn(),
};

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: () => Promise.resolve(mockSupabase) }));
vi.mock('@/lib/supabase/session-guard', () => ({ enforceSessionEpoch: async () => null }));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: async () => ({ allowed: true, retryAfter: 0 }),
  rateLimitResponse: (retryAfter: number) => ({
    status: 429,
    json: async () => ({ error: 'Too many requests', retryAfter }),
  }),
}));

const admin = vi.hoisted(() => ({ from: vi.fn(), insert: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: () => ({ from: admin.from }) }));

import { GET } from '../route';

describe('GET /api/[tenant]/export-pdf audit', () => {
  const params = Promise.resolve({ tenant: 'demo' });

  beforeEach(() => {
    vi.clearAllMocks();
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u-1' } }, error: null });
    mockSupabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'jwt' } }, error: null });
    mockSupabase.from.mockImplementation((table: string) => {
      if (table === 'profiles') {
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          single: async () => ({ data: { id: 'p-1', full_name: 'Dr. Salma Nabil', tenant_id: 't-1', tenants: { slug: 'demo' } }, error: null }),
        };
        return chain;
      }
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        order: () => chain,
        limit: async () => ({ data: [{ id: 'case-1' }], error: null }),
      };
      return chain;
    });
    admin.from.mockReturnValue({ insert: admin.insert });
    admin.insert.mockResolvedValue({ data: null, error: null });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'application/pdf' }),
      arrayBuffer: async () => new ArrayBuffer(4),
      text: async () => '',
    });
  });

  it('records the PDF export with the service-role client', async () => {
    const res = await GET(new Request('https://app.elogbook.dev/api/demo/export-pdf'), { params });
    expect(res.status).toBe(200);
    expect(admin.from).toHaveBeenCalledWith('audit_logs');
    expect(admin.insert).toHaveBeenCalledWith(expect.objectContaining({ action: 'export_pdf', resource_type: 'case_entries' }));
  });

  it('fails closed when the export audit row cannot be written', async () => {
    admin.insert.mockResolvedValueOnce({ data: null, error: new Error('denied') });
    const res = await GET(new Request('https://app.elogbook.dev/api/demo/export-pdf'), { params });
    expect(res.status).toBe(500);
    expect(res.headers.get('Content-Type') ?? '').not.toContain('application/pdf');
  });
});
