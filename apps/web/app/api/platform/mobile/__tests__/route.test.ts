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

const rpc = vi.fn();
const maybeSingle = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({ rpc })),
}));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
const serviceFrom = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: vi.fn(() => ({ from: serviceFrom })),
}));
vi.mock('@/lib/csrf', () => ({
  validateOrigin: vi.fn(() => null),
  defaultTrustedOrigins: vi.fn(() => ['https://app.elogbook.dev']),
}));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { validateOrigin } from '@/lib/csrf';
import { GET, POST } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = {
  ok: true as const,
  user: { id: '00000000-0000-0000-0000-0000000fa001' },
} as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

const SAVED = {
  id: true,
  maintenance_mode: true,
  maintenance_message: 'Scheduled maintenance',
  min_app_version: '2.1.0',
  force_update: false,
  update_url: null,
  announcement: null,
  updated_by: '00000000-0000-0000-0000-0000000fa001',
};

function postReq(body: unknown) {
  return new Request('https://app.elogbook.dev/api/platform/mobile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

describe('/api/platform/mobile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(validateOrigin).mockReturnValue(null);
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    rpc.mockResolvedValue({ data: SAVED, error: null });
    maybeSingle.mockResolvedValue({ data: { id: true, maintenance_mode: false }, error: null });
    serviceFrom.mockReturnValue({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
    });
  });

  it('denies non-platform callers on GET and POST', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    expect((await GET()).status).toBe(403);
    expect((await POST(postReq({ maintenance_mode: true }))).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns the singleton config on GET', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.config).toEqual({ id: true, maintenance_mode: false });
  });

  it('saves through the audited RPC with parsed values', async () => {
    const res = await POST(
      postReq({
        maintenance_mode: true,
        maintenance_message: ' Scheduled maintenance ',
        min_app_version: ' 2.1.0 ',
        force_update: false,
        update_url: 'https://apps.example.com/update',
        announcement: {
          title: ' Update ',
          body: ' Install 2.1.0 ',
          severity: 'warning',
          expires_at: '2099-12-31T23:59:59.000Z',
        },
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(rpc).toHaveBeenCalledWith('set_platform_mobile_config', {
      p_maintenance_mode: true,
      p_maintenance_message: 'Scheduled maintenance',
      p_min_app_version: '2.1.0',
      p_force_update: false,
      p_update_url: 'https://apps.example.com/update',
      p_announcement: {
        id: expect.any(String),
        title: 'Update',
        body: 'Install 2.1.0',
        severity: 'warning',
        expires_at: '2099-12-31T23:59:59.000Z',
      },
    });
    expect(serviceFrom).not.toHaveBeenCalled();
  });

  it('rejects invalid input before calling the RPC', async () => {
    expect((await POST(postReq({ min_app_version: '2.1' }))).status).toBe(400);
    expect((await POST(postReq({ force_update: true }))).status).toBe(400);
    expect((await POST(postReq({ update_url: 'http://insecure.example.com' }))).status).toBe(400);
    expect((await POST(postReq({ announcement: { title: '', body: 'x' } }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns 500 when the audited RPC fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'audit insert failed' } });
    const res = await POST(postReq({ maintenance_mode: true }));
    expect(res.status).toBe(500);
  });

  it('rejects cross-origin writes', async () => {
    vi.mocked(validateOrigin).mockReturnValue(new Response(null, { status: 403 }) as never);
    const res = await POST(postReq({ maintenance_mode: true }));
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
