import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * E2 loop 6 — invite expiry at acceptance.
 *
 * `/auth/callback` is where an invited account first receives a session. An
 * expired or already-consumed invite must end there: sign out and send the
 * person back to sign-in, never into the app.
 */

const h = vi.hoisted(() => ({
  rpcResult: { data: 'accepted' as string | null, error: null as { message: string } | null },
  rpcCalls: [] as { fn: string; args?: unknown }[],
  signOut: vi.fn(async () => ({ error: null })),
}));

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    readonly headers: Headers;
    constructor(_body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this.headers = new Headers(init?.headers);
    }
    async json() { return null; }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
    static redirect(url: string | URL, init?: number | ResponseInit) {
      const status = typeof init === 'number' ? init : init?.status ?? 307;
      return new MockNextResponse(null, { status, headers: { location: String(url) } });
    }
  }
  return { NextResponse: MockNextResponse };
});

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({
    auth: {
      exchangeCodeForSession: async () => ({ error: null }),
      rpc: async (fn: string, args?: unknown) => {
        h.rpcCalls.push({ fn, args });
        return h.rpcResult;
      },
      signOut: h.signOut,
      getUser: async () => ({ data: { user: { id: 'u-1', email: 'invited@example.org' } } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { tenant_id: 't-1', role: 'resident', tenants: { slug: 'demo' } },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

import { GET } from '../route';

function callbackUrl(params: Record<string, string>) {
  const url = new URL('https://app.elogbook.dev/auth/callback');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new Request(url);
}

describe('GET /auth/callback — invite expiry', () => {
  beforeEach(() => {
    h.rpcCalls.length = 0;
    h.signOut.mockClear();
    h.rpcResult = { data: 'accepted', error: null };
  });

  it('refuses a session for an expired invite', async () => {
    h.rpcResult = { data: 'expired', error: null };
    const res = await GET(callbackUrl({ code: 'abc', next: '/onboarding' }));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login?error=invite_expired');
    expect(h.signOut).toHaveBeenCalled();
    expect(h.rpcCalls[0]?.fn).toBe('accept_tenant_invite');
  });

  it('refuses a session for an invite already consumed by another account', async () => {
    h.rpcResult = { data: 'reused', error: null };
    const res = await GET(callbackUrl({ code: 'abc', next: '/onboarding' }));

    expect(res.headers.get('location')).toContain('/login?error=invite_expired');
    expect(h.signOut).toHaveBeenCalled();
  });

  it('admits a valid, unconsumed invite', async () => {
    h.rpcResult = { data: 'accepted', error: null };
    const res = await GET(callbackUrl({ code: 'abc', next: '/onboarding' }));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/onboarding');
    expect(h.signOut).not.toHaveBeenCalled();
  });

  it('does not lock everyone out when the invite RPC is unavailable', async () => {
    h.rpcResult = { data: null, error: { message: 'function does not exist' } };
    const res = await GET(callbackUrl({ code: 'abc', next: '/onboarding' }));

    expect(res.headers.get('location')).toContain('/onboarding');
    expect(h.signOut).not.toHaveBeenCalled();
  });
});
