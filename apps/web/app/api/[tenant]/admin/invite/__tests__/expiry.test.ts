import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * E2 loop 6 — invite expiry at creation.
 *
 * A sent invite is only valid for a bounded, configurable window. The row the
 * trigger reads must carry `expires_at`; an older pending invite for the same
 * address is superseded instead of silently staying usable.
 */

const h = vi.hoisted(() => ({
  inserts: [] as { table: string; rows: Record<string, unknown> }[],
  updates: [] as { table: string; values: Record<string, unknown>; filters: [string, unknown][] }[],
  deletes: [] as { table: string; filters: [string, unknown][] }[],
  inviteCalls: [] as string[],
  rateLimitCalls: [] as string[],
  failInviteFor: null as string | null,
}));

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
  checkRateLimit: async (key: string) => {
    h.rateLimitCalls.push(key);
    return { allowed: true, retryAfter: 0 };
  },
  rateLimitResponse: () => ({ status: 429, json: async () => ({ error: 'Too many requests.' }) }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({}),
}));

vi.mock('@/lib/supabase/require-admin', () => ({
  requireTenantAdmin: async () => ({
    ok: true,
    profile: { id: 'p-1', tenant_id: 't-1', role: 'institution_admin' },
    user: { id: 'u-1' },
  }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => ({
      insert: (rows: Record<string, unknown>) => {
        h.inserts.push({ table, rows });
        return Promise.resolve({ error: null });
      },
      update: (values: Record<string, unknown>) => {
        const entry: { table: string; values: Record<string, unknown>; filters: [string, unknown][] } = {
          table,
          values,
          filters: [],
        };
        h.updates.push(entry);
        const chain = {
          eq: (col: string, val: unknown) => {
            entry.filters.push([col, val]);
            return chain;
          },
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
        return chain;
      },
      delete: () => {
        const entry: { table: string; filters: [string, unknown][] } = { table, filters: [] };
        h.deletes.push(entry);
        const chain = {
          eq: (col: string, val: unknown) => {
            entry.filters.push([col, val]);
            return chain;
          },
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        };
        return chain;
      },
    }),
    auth: {
      admin: {
        inviteUserByEmail: async (email: string) => {
          h.inviteCalls.push(email);
          if (h.failInviteFor === email) {
            return { data: null, error: { message: 'SMTP not configured' } };
          }
          return { data: { user: { id: `invited-${email}` } }, error: null };
        },
      },
    },
  }),
}));

import { POST } from '../route';

function makeRequest(body: unknown): Request {
  return new Request('https://app.elogbook.dev/api/demo/admin/invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const DAY_MS = 86_400_000;

describe('POST /api/[tenant]/admin/invite — expiry', () => {
  beforeEach(() => {
    h.inserts.length = 0;
    h.updates.length = 0;
    h.deletes.length = 0;
    h.inviteCalls.length = 0;
    h.rateLimitCalls.length = 0;
    h.failInviteFor = null;
    delete process.env.INVITE_TTL_DAYS;
  });

  afterEach(() => {
    delete process.env.INVITE_TTL_DAYS;
  });

  it('writes a 7-day expires_at on the invite row', async () => {
    const before = Date.now();
    const res = await POST(makeRequest({ email: 'Resident@Example.org', full_name: 'Rita Resident' }), {
      params: Promise.resolve({ tenant: 'demo' }),
    });
    expect(res.status).toBe(200);

    const invite = h.inserts.find((i) => i.table === 'tenant_invites');
    expect(invite).toBeDefined();
    const expiresAt = new Date(String(invite?.rows.expires_at)).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 7 * DAY_MS - 5_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS + 5_000);
    expect(invite?.rows.email).toBe('resident@example.org');
  });

  it('honours INVITE_TTL_DAYS within the allowed range', async () => {
    process.env.INVITE_TTL_DAYS = '2';
    const before = Date.now();
    await POST(makeRequest({ email: 'two@example.org', full_name: 'Two Days' }), {
      params: Promise.resolve({ tenant: 'demo' }),
    });

    const invite = h.inserts.find((i) => i.table === 'tenant_invites');
    const expiresAt = new Date(String(invite?.rows.expires_at)).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 2 * DAY_MS - 5_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 2 * DAY_MS + 5_000);
  });

  it('clamps an out-of-range INVITE_TTL_DAYS to the maximum (30 days)', async () => {
    process.env.INVITE_TTL_DAYS = '3650';
    const before = Date.now();
    await POST(makeRequest({ email: 'long@example.org', full_name: 'Long Window' }), {
      params: Promise.resolve({ tenant: 'demo' }),
    });

    const invite = h.inserts.find((i) => i.table === 'tenant_invites');
    const expiresAt = new Date(String(invite?.rows.expires_at)).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + 30 * DAY_MS - 5_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 30 * DAY_MS + 5_000);
  });

  it('supersedes an older pending invite for the same address before writing the new one', async () => {
    await POST(makeRequest({ email: 'again@example.org', full_name: 'Again Person' }), {
      params: Promise.resolve({ tenant: 'demo' }),
    });

    const supersede = h.updates.find((u) => u.table === 'tenant_invites');
    expect(supersede).toBeDefined();
    expect(supersede?.values.status).toBe('expired');
    const filterKeys = supersede?.filters.map(([col]) => col) ?? [];
    expect(filterKeys).toContain('email');
    expect(filterKeys).toContain('status');
  });
});

describe('POST /api/[tenant]/admin/invite — bulk batch', () => {
  beforeEach(() => {
    h.inserts.length = 0;
    h.updates.length = 0;
    h.deletes.length = 0;
    h.inviteCalls.length = 0;
    h.rateLimitCalls.length = 0;
    h.failInviteFor = null;
  });

  it('invites a batch in one request under one rate-limit token', async () => {
    const res = await POST(
      makeRequest({
        role: 'supervisor',
        emails: [
          { email: 'one@example.org', full_name: 'One' },
          { email: 'two@example.org', full_name: 'Two' },
        ],
      }),
      { params: Promise.resolve({ tenant: 'demo' }) },
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload).toMatchObject({
      success: true,
      invited: ['one@example.org', 'two@example.org'],
      failed: [],
    });
    expect(h.rateLimitCalls).toEqual(['invite:demo']);
    expect(h.inviteCalls).toEqual(['one@example.org', 'two@example.org']);
    const inviteRows = h.inserts.filter((i) => i.table === 'tenant_invites');
    expect(inviteRows).toHaveLength(2);
    expect(inviteRows.map((r) => r.rows.role)).toEqual(['supervisor', 'supervisor']);
  });

  it('reports a failed address without aborting the rest of the batch', async () => {
    h.failInviteFor = 'bad@example.org';
    const res = await POST(
      makeRequest({
        emails: [
          { email: 'ok@example.org', full_name: 'Ok' },
          { email: 'bad@example.org', full_name: 'Bad' },
          { email: 'not-an-email', full_name: 'Invalid' },
          { email: 'ok@example.org', full_name: 'Duplicate' },
        ],
      }),
      { params: Promise.resolve({ tenant: 'demo' }) },
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.invited).toEqual(['ok@example.org']);
    expect(payload.failed).toEqual([
      { email: 'bad@example.org', error: 'Invitation email could not be sent: SMTP not configured' },
      { email: 'not-an-email', error: 'A valid email address is required.' },
      { email: 'ok@example.org', error: 'Duplicate address in this batch.' },
    ]);
    expect(h.deletes.some((d) => d.table === 'tenant_invites')).toBe(true);
  });

  it('rejects batches over the 200-address cap', async () => {
    const emails = Array.from({ length: 201 }, (_, i) => ({ email: `u${i}@example.org` }));
    const res = await POST(makeRequest({ emails }), { params: Promise.resolve({ tenant: 'demo' }) });
    expect(res.status).toBe(400);
    expect(h.inviteCalls).toHaveLength(0);
  });
});
