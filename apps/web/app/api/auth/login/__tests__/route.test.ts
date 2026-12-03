import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * E2 loop 6 — per-account login throttling and enumeration resistance.
 *
 * The browser must not talk to GoTrue directly for password login: that path
 * is only rate-limited by IP. This route throttles by account (hashed email),
 * returns one uniform failure for known and unknown addresses, and clears the
 * counter on success.
 */

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  resets: [] as string[],
  signInResult: { data: {} as Record<string, unknown>, error: null as { message: string } | null },
  signInCalls: [] as { email: string; password: string }[],
  profileLookups: 0,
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

vi.mock('@/lib/client-ip', () => ({
  getClientIp: () => '203.0.113.9',
}));

vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: async (key: string, maxRequests = 30) => {
    const next = (h.counters.get(key) ?? 0) + 1;
    h.counters.set(key, next);
    return next > maxRequests
      ? { allowed: false, retryAfter: 60 }
      : { allowed: true, retryAfter: 0 };
  },
  resetRateLimit: async (key: string) => {
    h.resets.push(key);
    h.counters.delete(key);
  },
  rateLimitResponse: (retryAfter: number) => ({
    status: 429,
    json: async () => ({ error: 'Too many requests. Please wait before trying again.' }),
    headers: new Headers({ 'Retry-After': String(retryAfter) }),
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({
    auth: {
      signInWithPassword: async (creds: { email: string; password: string }) => {
        h.signInCalls.push(creds);
        return h.signInResult;
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            h.profileLookups++;
            return { data: { tenants: { slug: 'demo' } }, error: null };
          },
        }),
      }),
    }),
  }),
}));

import { POST } from '../route';

function makeRequest(body: unknown): Request {
  return new Request('https://app.elogbook.dev/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/auth/login', () => {
  beforeEach(() => {
    h.counters.clear();
    h.resets.length = 0;
    h.signInCalls.length = 0;
    h.profileLookups = 0;
    h.signInResult = { data: {}, error: { message: 'Invalid login credentials' } };
  });

  it('returns the same response for a known and an unknown email', async () => {
    const known = await POST(makeRequest({ email: 'known@example.org', password: 'wrong-password' }));
    const knownBody = await known.json();

    h.counters.clear();
    const unknown = await POST(makeRequest({ email: 'nobody@example.org', password: 'wrong-password' }));
    const unknownBody = await unknown.json();

    expect(known.status).toBe(401);
    expect(unknown.status).toBe(known.status);
    expect(unknownBody).toEqual(knownBody);
    expect(knownBody).toEqual({ error: 'Invalid email or password.' });
    // GoTrue is called for both, so the work and timing are comparable.
    expect(h.signInCalls.map((c) => c.email)).toEqual(['known@example.org', 'nobody@example.org']);
    expect(h.profileLookups).toBe(0);
  });

  it('locks the account after five failed attempts even as the IP stays under its limit', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await POST(makeRequest({ email: 'Locked@Example.org', password: 'wrong' }));
      expect(res.status).toBe(401);
    }
    const blocked = await POST(makeRequest({ email: 'locked@example.org  ', password: 'wrong' }));
    expect(blocked.status).toBe(429);
    expect(h.signInCalls).toHaveLength(5);
    expect(h.counters.has('login:203.0.113.9')).toBe(true);
  });

  it('does not count successful logins toward the lockout and clears failures', async () => {
    h.signInResult = { data: {}, error: { message: 'Invalid login credentials' } };
    await POST(makeRequest({ email: 'user@example.org', password: 'wrong' }));
    expect(h.counters.size).toBeGreaterThan(0);

    h.signInResult = { data: { user: { id: 'u-1' } }, error: null };
    const ok = await POST(makeRequest({ email: 'user@example.org', password: 'correct horse battery staple' }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ redirectUrl: '/demo/dashboard' });
    expect(h.resets.some((key) => key.startsWith('login-account:'))).toBe(true);
  });

  it('rejects a missing email or password without calling GoTrue', async () => {
    const noEmail = await POST(makeRequest({ email: '', password: 'x' }));
    expect(noEmail.status).toBe(400);
    const noPassword = await POST(makeRequest({ email: 'a@example.org', password: '' }));
    expect(noPassword.status).toBe(400);
    expect(h.signInCalls).toHaveLength(0);
  });

  it('throttles the source IP independently of the account', async () => {
    h.counters.set('login:203.0.113.9', 30);
    const res = await POST(makeRequest({ email: 'fresh@example.org', password: 'wrong' }));
    expect(res.status).toBe(429);
    expect(h.signInCalls).toHaveLength(0);
  });
});
