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
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
});

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn() }));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: vi.fn() }));
vi.mock('@/lib/csrf', () => ({
  validateOrigin: vi.fn(() => null),
  defaultTrustedOrigins: vi.fn(() => ['https://app.elogbook.dev']),
}));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));

import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin } from '@/lib/csrf';
import { GET, POST } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'u-operator' } } as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

const rpcAdmin = vi.fn();
const rpcSession = vi.fn();

beforeEach(() => {
  vi.mocked(createServerSupabase).mockResolvedValue({ rpc: rpcSession } as never);
  vi.mocked(createServiceRoleClient).mockReturnValue({ rpc: rpcAdmin } as never);
  vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
  vi.mocked(validateOrigin).mockReturnValue(null);
  rpcAdmin.mockReset();
  rpcSession.mockReset();
});

function postRequest(body: unknown) {
  return new Request('https://app.elogbook.dev/api/platform/feature-flags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('platform feature flags route', () => {
  it('GET requires a platform admin', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await GET();
    expect(res.status).toBe(403);
  });

  it('GET returns allowlisted flags with defaults for missing rows', async () => {
    rpcAdmin.mockResolvedValue({
      data: [{ module_key: 'benchmarks', enabled: false }],
      error: null,
    });
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    const benchmarks = body.flags.find((f: { key: string }) => f.key === 'benchmarks');
    const compliance = body.flags.find((f: { key: string }) => f.key === 'compliance');
    expect(benchmarks.enabled).toBe(false);
    expect(compliance.enabled).toBe(true);
  });

  it('POST rejects a non-admin and a bad CSRF origin', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    expect((await POST(postRequest({ module_key: 'benchmarks', enabled: false }))).status).toBe(403);

    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    vi.mocked(validateOrigin).mockReturnValue(new Response(null, { status: 403 }) as never);
    expect((await POST(postRequest({ module_key: 'benchmarks', enabled: false }))).status).toBe(403);
    expect(rpcSession).not.toHaveBeenCalled();
  });

  it('POST rejects unknown modules, non-booleans and long reasons', async () => {
    for (const body of [
      { module_key: 'billing', enabled: false },
      { module_key: 'benchmarks', enabled: 'false' },
      { module_key: 'benchmarks', enabled: false, reason: 'x'.repeat(301) },
      { module_key: 'benchmarks', enabled: false, extra: true },
    ]) {
      expect((await POST(postRequest(body))).status).toBe(400);
    }
    expect(rpcSession).not.toHaveBeenCalled();
  });

  it('POST calls the audited RPC with the operator session and returns the new state', async () => {
    rpcSession.mockResolvedValue({
      data: { module_key: 'benchmarks', enabled: false },
      error: null,
    });
    const res = await POST(postRequest({ module_key: 'benchmarks', enabled: false, reason: ' incident ' }));
    expect(res.status).toBe(200);
    expect(rpcSession).toHaveBeenCalledWith('set_platform_web_feature_flag', {
      p_module_key: 'benchmarks',
      p_enabled: false,
      p_reason: 'incident',
    });
    const body = await res.json();
    expect(body.flag).toEqual({ module_key: 'benchmarks', enabled: false });
  });

  it('POST maps an authority error from the RPC to 403', async () => {
    rpcSession.mockResolvedValue({
      data: null,
      error: { message: 'active platform administrator required' },
    });
    const res = await POST(postRequest({ module_key: 'benchmarks', enabled: false }));
    expect(res.status).toBe(403);
  });
});
