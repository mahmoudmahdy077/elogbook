import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * E2 loop 6 — self-service reset: per-account throttle and no enumeration.
 *
 * The response must be identical whether or not the address exists. The
 * per-account counter is what stops a distributed attacker from probing one
 * mailbox from many addresses, and it is keyed on a hash so the address is
 * not stored in the limiter.
 */

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  resetCalls: [] as { email: string }[],
  resetResult: { error: null as { message: string } | null },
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
  rateLimitResponse: (retryAfter: number) => ({
    status: 429,
    json: async () => ({ error: 'Too many requests. Please wait before trying again.' }),
    headers: new Headers({ 'Retry-After': String(retryAfter) }),
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({
    auth: {
      resetPasswordForEmail: async (email: string) => {
        h.resetCalls.push({ email });
        return { data: {}, error: h.resetResult.error };
      },
    },
  }),
}));

import { POST } from '../route';

function makeRequest(body: unknown): Request {
  return new Request('https://app.elogbook.dev/api/auth/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const UNIFORM = {
  message: 'If an account exists for that email, a reset link is on its way.',
};

describe('POST /api/auth/reset', () => {
  beforeEach(() => {
    h.counters.clear();
    h.resetCalls.length = 0;
    h.resetResult = { error: null };
  });

  it('returns the same body and status for a known and an unknown email', async () => {
    const known = await POST(makeRequest({ email: 'known@example.org' }));
    const knownBody = await known.json();

    h.counters.clear();
    const unknown = await POST(makeRequest({ email: 'nobody@example.org' }));
    const unknownBody = await unknown.json();

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(known.status);
    expect(unknownBody).toEqual(knownBody);
    expect(knownBody).toEqual(UNIFORM);
    expect(h.resetCalls.map((c) => c.email)).toEqual(['known@example.org', 'nobody@example.org']);
  });

  it('still returns the uniform body when GoTrue reports an error', async () => {
    h.resetResult = { error: { message: 'user not found' } };
    const res = await POST(makeRequest({ email: 'ghost@example.org' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(UNIFORM);
  });

  it('limits one address to three requests per window regardless of source IP', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await POST(makeRequest({ email: 'Target@Example.org' }));
      expect(res.status).toBe(200);
    }
    const blocked = await POST(makeRequest({ email: 'target@example.org' }));
    expect(blocked.status).toBe(429);
    expect(h.resetCalls).toHaveLength(3);
  });

  it('rejects a malformed email without calling GoTrue', async () => {
    const res = await POST(makeRequest({ email: 'not-an-email' }));
    expect(res.status).toBe(400);
    expect(h.resetCalls).toHaveLength(0);
  });
});
