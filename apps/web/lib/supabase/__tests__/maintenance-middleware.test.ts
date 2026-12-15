import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly _body: unknown;
    readonly headers: Headers;
    cookies = {
      _cookies: {} as Record<string, { value: string; options?: Record<string, unknown> }>,
      set(name: string, value: string, options?: Record<string, unknown>) {
        this._cookies[name] = { value, options };
      },
      get(name: string) { return this._cookies[name]; },
      getAll() { return Object.entries(this._cookies).map(([k, v]) => ({ name: k, value: v.value })); },
    };

    constructor(body?: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this._body = body;
      this.headers = new Headers(init?.headers);
    }
    async json() { return this._body; }
    async text() { return typeof this._body === 'string' ? this._body : JSON.stringify(this._body ?? ''); }
    static json(body: unknown, init?: ResponseInit) {
      const res = new MockNextResponse(body, init);
      res.headers.set('content-type', 'application/json');
      return res;
    }
    static next(_opts?: unknown) {
      return new MockNextResponse();
    }
    static redirect(url: string | URL) {
      const res = new MockNextResponse(null, { status: 307 });
      res.headers.set('Location', typeof url === 'string' ? url : url.toString());
      return res;
    }
  }
  return { NextResponse: MockNextResponse };
});

const mockRpc = vi.fn();
const mockFrom = vi.fn();
const mockAuth = {
  getUser: vi.fn(),
  getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
  signOut: vi.fn().mockResolvedValue({ error: null }),
  mfa: {
    listFactors: vi.fn().mockResolvedValue({ data: { all: [] }, error: null }),
    getAuthenticatorAssuranceLevel: vi
      .fn()
      .mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null }),
  },
};

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(() => ({
    from: mockFrom,
    auth: mockAuth,
    rpc: mockRpc,
  })),
}));

import type { NextRequest } from 'next/server';
const { updateSession } = await import('../middleware');

function makeNextRequest(
  url: string,
  opts: { method?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(opts.headers || {});
  return {
    method: opts.method || 'GET',
    url,
    nextUrl: new URL(url),
    headers,
    cookies: {
      get() { return undefined; },
      getAll() { return []; },
      set() {},
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function setMaintenance(data: Record<string, unknown> | null, error: unknown = null) {
  mockRpc.mockResolvedValue({ data, error });
}

function authenticatedAs(userId = 'u-1') {
  mockAuth.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  mockFrom.mockReturnValue({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { role: 'resident', tenant_id: 't-1', auth_epoch: 0, tenants: { slug: 'demo' } },
          error: null,
        }),
        maybeSingle: vi.fn().mockResolvedValue({ data: { role: 'resident' }, error: null }),
      }),
    }),
  });
}

describe('middleware web maintenance enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    mockAuth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
      data: { currentLevel: 'aal1' },
      error: null,
    });
    mockAuth.mfa.listFactors.mockResolvedValue({ data: { all: [] }, error: null });
    setMaintenance({ mode: 'off', message: null, expires_at: null, revision: 0 });
  });

  it('full mode returns 503 HTML maintenance page for anonymous public pages', async () => {
    setMaintenance({ mode: 'full', message: 'Upgrading the database.', expires_at: null, revision: 1 });
    for (const route of ['/login', '/privacy', '/terms', '/pricing', '/contact']) {
      const res = await updateSession(makeNextRequest(`https://app.elogbook.dev${route}`));
      expect(res.status).toBe(503);
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(res.headers.get('retry-after')).toBeTruthy();
      expect(await res.text()).toContain('Upgrading the database.');
    }
  });

  it('full mode returns 503 JSON for API routes', async () => {
    setMaintenance({ mode: 'full', message: 'Upgrading the database.', expires_at: null, revision: 1 });
    authenticatedAs();
    const res = await updateSession(
      makeNextRequest('https://app.elogbook.dev/api/demo/cases', { method: 'GET' }),
    );
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('maintenance_full');
    expect(body.error).toBe('Upgrading the database.');
  });

  it('full mode blocks authenticated app pages with 503', async () => {
    setMaintenance({ mode: 'full', message: 'Maintenance', expires_at: null, revision: 1 });
    authenticatedAs();
    const res = await updateSession(
      makeNextRequest('https://app.elogbook.dev/demo/dashboard', { method: 'GET' }),
    );
    expect(res.status).toBe(503);
  });

  it.each(['/api/health', '/api/ready'])('full mode keeps %s reachable', async (route) => {
    setMaintenance({ mode: 'full', message: 'Maintenance', expires_at: null, revision: 1 });
    const res = await updateSession(makeNextRequest(`https://app.elogbook.dev${route}`));
    expect(res.status).not.toBe(503);
    expect(res.status).not.toBe(403);
  });

  it('full mode keeps platform admin pages and APIs reachable', async () => {
    setMaintenance({ mode: 'full', message: 'Maintenance', expires_at: null, revision: 1 });
    authenticatedAs('operator-1');

    const page = await updateSession(
      makeNextRequest('https://app.elogbook.dev/platform', { method: 'GET' }),
    );
    expect(page.status).not.toBe(503);
    expect(page.status).not.toBe(403);

    const api = await updateSession(
      makeNextRequest('https://app.elogbook.dev/api/platform/maintenance', {
        method: 'POST',
        headers: { origin: 'https://app.elogbook.dev' },
      }),
    );
    expect(api.status).not.toBe(503);
    expect(api.status).not.toBe(403);
  });

  it('read_only allows GET requests to normal pages and APIs', async () => {
    setMaintenance({ mode: 'read_only', message: null, expires_at: null, revision: 2 });
    authenticatedAs();
    const api = await updateSession(
      makeNextRequest('https://app.elogbook.dev/api/demo/cases', { method: 'GET' }),
    );
    expect(api.status).not.toBe(403);
    expect(api.status).not.toBe(503);

    const page = await updateSession(
      makeNextRequest('https://app.elogbook.dev/demo/dashboard', { method: 'GET' }),
    );
    expect(page.status).not.toBe(403);
    expect(page.status).not.toBe(503);
  });

  it('read_only blocks state-changing API requests with clear JSON 403', async () => {
    setMaintenance({
      mode: 'read_only',
      message: 'Nightly import in progress.',
      expires_at: null,
      revision: 2,
    });
    const res = await updateSession(
      makeNextRequest('https://app.elogbook.dev/api/contact', {
        method: 'POST',
        headers: { origin: 'https://app.elogbook.dev' },
      }),
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('maintenance_read_only');
    expect(body.error).toMatch(/Nightly import/);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('treats an expired maintenance window as off', async () => {
    setMaintenance({
      mode: 'full',
      message: 'Old window',
      expires_at: '2020-01-01T00:00:00.000Z',
      revision: 3,
    });
    const res = await updateSession(makeNextRequest('https://app.elogbook.dev/login'));
    expect(res.status).not.toBe(503);
  });

  it('fails open when the maintenance state cannot be read', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'connection refused' } });
    const res = await updateSession(makeNextRequest('https://app.elogbook.dev/login'));
    expect(res.status).not.toBe(503);
    expect(res.status).not.toBe(403);
  });
});
