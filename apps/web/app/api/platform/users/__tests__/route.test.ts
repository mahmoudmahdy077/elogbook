import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: vi.fn() }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { GET } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = { ok: true as const, user: { id: 'op-1' } } as unknown as GuardResult;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

const ROW = {
  id: 'profile-1',
  tenant_id: 'tenant-1',
  user_id: 'secret-auth-user-id',
  role: 'institution_admin',
  full_name: 'Mona Hassan',
  status: 'active',
  created_at: '2026-12-17T10:00:00.000Z',
  tenants: { name: 'Cairo University Hospital', slug: 'cairo-university' },
};

function mockAdmin(opts: { rows?: unknown[]; error?: { message: string } | null } = {}) {
  const limit = vi.fn(async () => ({ data: opts.rows ?? [ROW], error: opts.error ?? null }));
  const order = vi.fn(() => ({ limit }));
  const select = vi.fn(() => ({ order }));
  const from = vi.fn(() => ({ select }));
  vi.mocked(createServiceRoleClient).mockReturnValue({ from } as never);
  return { from, limit };
}

describe('GET /api/platform/users', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
  });

  it('denies non-platform callers', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/users'));
    expect(res.status).toBe(403);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
  });

  it('lists profiles with tenant display fields and no auth user id', async () => {
    mockAdmin();
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/users?limit=25'));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.users).toHaveLength(1);
    expect(json.users[0]).toMatchObject({
      id: 'profile-1',
      fullName: 'Mona Hassan',
      tenantName: 'Cairo University Hospital',
      tenantSlug: 'cairo-university',
    });
    expect(json.users[0].user_id).toBeUndefined();
  });

  it('returns 500 when the directory query fails', async () => {
    mockAdmin({ error: { message: 'boom' } });
    const res = await GET(new Request('https://app.elogbook.dev/api/platform/users'));
    expect(res.status).toBe(500);
  });
});
