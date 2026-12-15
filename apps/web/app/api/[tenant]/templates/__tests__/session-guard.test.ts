import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * CORE loop 4 — template mutations must run the same session guard as reads.
 *
 * GET and duplicate already call enforceSessionEpoch (status, auth_epoch, AAL2).
 * POST/PUT/DELETE did not, so a deactivated or stale-epoch institution admin
 * could still create, edit or delete a template during the access-token window
 * even though every other admin route refused them.
 */

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  client: null as unknown,
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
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

vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: async () => ({ allowed: true, retryAfter: 0 }),
  rateLimitResponse: () => ({ status: 429, json: async () => ({ error: 'Too many requests' }) }),
}));

vi.mock('@/lib/supabase/session-guard', () => ({
  enforceSessionEpoch: (...args: unknown[]) => h.guard(...args),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => h.client,
}));

import { POST } from '../route';
import { PUT } from '../[id]/route';

const PROFILE = {
  id: 'p-admin',
  tenant_id: 't-1',
  role: 'institution_admin',
  auth_epoch: 3,
  tenants: { slug: 'demo' },
};

function client() {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2' } }),
        listFactors: async () => ({ data: { all: [{ status: 'verified' }] } }),
      },
    },
    from: (table: string) => {
      let mode: 'select' | 'insert' | 'update' = 'select';
      const chain: Record<string, unknown> = {};
      const pass = () => chain;
      chain.select = pass;
      chain.eq = pass;
      chain.is = pass;
      chain.or = pass;
      chain.order = pass;
      chain.limit = pass;
      chain.in = pass;
      chain.insert = (rows: Record<string, unknown>) => {
        mode = 'insert';
        h.inserted.push(rows);
        return chain;
      };
      chain.update = (values: Record<string, unknown>) => {
        mode = 'update';
        h.updated.push(values);
        return chain;
      };
      const row = () => {
        if (table === 'profiles') return PROFILE;
        if (mode === 'insert') return { id: 'tpl-new', tenant_id: 't-1' };
        if (mode === 'update') return { id: 'tpl-1', ...h.updated[h.updated.length - 1] };
        return {
          id: 'tpl-1',
          tenant_id: 't-1',
          name: 'Core Template',
          specialty: 'Surgery',
          fields: [{ key: 'procedure', label: 'Procedure', type: 'text' }],
          required_fields: [],
        };
      };
      chain.single = async () => ({ data: row(), error: null });
      chain.maybeSingle = async () => ({
        data: table === 'case_templates' ? null : row(),
        error: null,
      });
      return chain;
    },
  };
}

const VALID_BODY = {
  name: 'Core Template',
  specialty: 'Surgery',
  fields: [{ key: 'procedure', label: 'Procedure', type: 'text' }],
  required_fields: [],
};

function post(body: unknown): Request {
  return new Request('https://app.elogbook.dev/api/demo/templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('template mutations — session guard', () => {
  beforeEach(() => {
    h.guard.mockReset();
    h.inserted.length = 0;
    h.updated.length = 0;
    h.client = client();
  });

  it('POST refuses when the session guard rejects (stale epoch / deactivated admin)', async () => {
    h.guard.mockResolvedValueOnce({
      status: 401,
      json: async () => ({ error: 'Session is no longer valid' }),
    });

    const res = await POST(post(VALID_BODY), { params: Promise.resolve({ tenant: 'demo' }) });

    expect(res.status).toBe(401);
    expect(h.guard).toHaveBeenCalled();
    expect(h.inserted).toHaveLength(0);
  });

  it('POST creates the template when the guard passes', async () => {
    h.guard.mockResolvedValueOnce(null);
    const res = await POST(post(VALID_BODY), { params: Promise.resolve({ tenant: 'demo' }) });
    expect(res.status).toBe(201);
    expect(h.inserted).toHaveLength(1);
  });

  it('PUT merges and validates a partial template edit', async () => {
    h.guard.mockResolvedValueOnce(null);

    const res = await PUT(
      new Request('https://app.elogbook.dev/api/demo/templates/tpl-1', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Renamed' }),
      }),
      { params: Promise.resolve({ tenant: 'demo', id: 'tpl-1' }) },
    );

    expect(res.status).toBe(200);
    expect(h.updated).toHaveLength(1);
    expect(h.updated[0]).toMatchObject({
      name: 'Renamed',
      specialty: 'Surgery',
      required_fields: [],
    });
  });

  it('PUT refuses when the session guard rejects', async () => {
    h.guard.mockResolvedValueOnce({
      status: 401,
      json: async () => ({ error: 'Session is no longer valid' }),
    });

    const res = await PUT(
      new Request('https://app.elogbook.dev/api/demo/templates/tpl-1', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Renamed' }),
      }),
      { params: Promise.resolve({ tenant: 'demo', id: 'tpl-1' }) },
    );

    expect(res.status).toBe(401);
    expect(h.guard).toHaveBeenCalled();
    expect(h.updated).toHaveLength(0);
  });
});
