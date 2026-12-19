import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));

import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { checkRateLimit } from '@/lib/rate-limit-redis';
import { GET } from '../lookup/route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'op-1' } } as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

const LOOKUP = {
  user_id: '11111111-1111-4111-8111-111111111111',
  email: 'target@example.com',
  has_profile: true,
  full_name: 'Target User',
  role: 'resident',
  status: 'active',
  tenant_name: 'Demo Hospital',
  tenant_slug: 'demo',
};

function mockRpc(result: { data?: unknown; error?: { message: string } | null } = {}) {
  const rpc = vi.fn(async () => ({
    data: result.data === undefined ? LOOKUP : result.data,
    error: result.error ?? null,
  }));
  vi.mocked(createServerSupabase).mockResolvedValue({ rpc } as never);
  return { rpc };
}

function getReq(email?: string) {
  const url = email === undefined
    ? 'https://app.elogbook.dev/api/platform/operators/lookup'
    : `https://app.elogbook.dev/api/platform/operators/lookup?email=${encodeURIComponent(email)}`;
  return new Request(url);
}

describe('GET /api/platform/operators/lookup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, retryAfter: 0 });
  });

  it('denies non-platform callers', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await GET(getReq('target@example.com'));
    expect(res.status).toBe(403);
  });

  it('returns 429 when the operator is rate limited', async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false, retryAfter: 30 });
    const res = await GET(getReq('target@example.com'));
    expect(res.status).toBe(429);
  });

  it('validates the email before calling the RPC', async () => {
    const { rpc } = mockRpc();
    expect((await GET(getReq())).status).toBe(400);
    expect((await GET(getReq('not-an-email'))).status).toBe(400);
    expect((await GET(getReq('a'.repeat(330) + '@example.com'))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('looks up a user with a normalised email', async () => {
    const { rpc } = mockRpc();
    const res = await GET(getReq('  Target@Example.COM '));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('lookup_platform_user_by_email', {
      p_email: 'target@example.com',
    });
    const json = await res.json();
    expect(json.user).toEqual(LOOKUP);
    expect(vi.mocked(checkRateLimit)).toHaveBeenCalledWith('platform-operator-lookup:op-1', 30);
  });

  it('returns 404 when no account matches the email', async () => {
    mockRpc({ data: null });
    const res = await GET(getReq('nobody@example.com'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain('No user found');
  });

  it('maps RPC errors to honest HTTP statuses', async () => {
    mockRpc({ data: null, error: { message: 'active platform administrator required' } });
    expect((await GET(getReq('target@example.com'))).status).toBe(403);
    mockRpc({ data: null, error: { message: 'a valid email is required' } });
    expect((await GET(getReq('target@example.com'))).status).toBe(400);
    mockRpc({ data: null, error: { message: 'boom' } });
    expect((await GET(getReq('target@example.com'))).status).toBe(500);
  });

  it('returns 500 when the RPC payload is malformed', async () => {
    mockRpc({ data: { user_id: 'not-a-uuid' } });
    const res = await GET(getReq('target@example.com'));
    expect(res.status).toBe(500);
  });
});
