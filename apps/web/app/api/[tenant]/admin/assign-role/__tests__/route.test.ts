import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  updateUserById: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } } })) },
    rpc: mocks.rpc,
  })),
}));
vi.mock('@/lib/supabase/require-admin', () => ({ requireTenantAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: vi.fn(() => ({
    auth: { admin: { updateUserById: mocks.updateUserById } },
  })),
}));
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn(),
}));
vi.mock('@/lib/csrf', () => ({
  validateOrigin: vi.fn(() => null),
  defaultTrustedOrigins: vi.fn(() => []),
}));

import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { POST } from '../route';

type Guard = Awaited<ReturnType<typeof requireTenantAdmin>>;
function operator(role = 'institution_admin') {
  return {
    ok: true as const,
    profile: { id: 'p1', tenant_id: 't1', role },
    user: { id: 'u1' },
  } as unknown as Guard;
}
const DENIED = { ok: false as const, error: 'Forbidden', status: 403 as const } as unknown as Guard;

const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

function postReq(body: unknown) {
  return new Request('http://localhost/api/demo/admin/assign-role', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'content-length': '80' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

describe('/api/[tenant]/admin/assign-role', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireTenantAdmin).mockResolvedValue(operator());
    mocks.rpc.mockResolvedValue({
      data: {
        profile_id: 'p2',
        user_id: 'u2',
        role: 'supervisor',
        previous_role: 'resident',
        unchanged: false,
      },
      error: null,
    });
    mocks.updateUserById.mockResolvedValue({ data: {}, error: null });
  });

  it('denies non-admins before any RPC call', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(DENIED);
    const res = await POST(postReq({ user_id: 'p2', role: 'supervisor' }), ctx);
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('validates body and role before calling the RPC', async () => {
    expect((await POST(postReq({}), ctx)).status).toBe(400);
    expect((await POST(postReq({ user_id: 'p2', role: 'owner' }), ctx)).status).toBe(400);
    expect((await POST(postReq({ user_id: 123, role: 'supervisor' }), ctx)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('blocks an institution_admin from assigning the admin role', async () => {
    vi.mocked(requireTenantAdmin).mockResolvedValue(operator('institution_admin'));
    const res = await POST(postReq({ user_id: 'p2', role: 'admin' }), ctx);
    expect(res.status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('assigns the role through the atomic RPC and mirrors app_metadata', async () => {
    const res = await POST(postReq({ user_id: 'p2', role: 'supervisor' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('assign_tenant_role', {
      p_profile_id: 'p2',
      p_role: 'supervisor',
    });
    expect(createServiceRoleClient).toHaveBeenCalledTimes(1);
    expect(mocks.updateUserById).toHaveBeenCalledWith('u2', {
      app_metadata: { user_role: 'supervisor' },
    });
  });

  it('skips app_metadata sync when the role is unchanged', async () => {
    mocks.rpc.mockResolvedValue({
      data: { user_id: 'u2', role: 'supervisor', unchanged: true },
      error: null,
    });
    const res = await POST(postReq({ user_id: 'p2', role: 'supervisor' }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, unchanged: true });
    expect(createServiceRoleClient).not.toHaveBeenCalled();
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });

  it('maps RPC errors to HTTP statuses', async () => {
    const cases: Array<[string, number]> = [
      ['42501', 403],
      ['22023', 400],
      ['P0002', 404],
      ['P0003', 409],
      ['P0001', 400],
      ['XX000', 500],
    ];
    for (const [code, status] of cases) {
      mocks.rpc.mockResolvedValue({ data: null, error: { code, message: 'err' } });
      const res = await POST(postReq({ user_id: 'p2', role: 'supervisor' }), ctx);
      expect(res.status).toBe(status);
      expect(mocks.updateUserById).not.toHaveBeenCalled();
    }
  });

  it('returns 500 when the RPC returns no record', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const res = await POST(postReq({ user_id: 'p2', role: 'supervisor' }), ctx);
    expect(res.status).toBe(500);
  });

  it('keeps success when app_metadata sync fails, logging the error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.updateUserById.mockResolvedValue({ data: null, error: { message: 'gotrue down' } });
    const res = await POST(postReq({ user_id: 'p2', role: 'supervisor' }), ctx);
    expect(res.status).toBe(200);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
