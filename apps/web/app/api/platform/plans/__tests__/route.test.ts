import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { GET, POST } from '../route';

type GuardResult = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const DENIED = {
  ok: false as const,
  error: 'Platform access required',
  status: 403 as const,
} as unknown as GuardResult;

describe('/api/platform/plans guard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies GET to non-platform users', async () => {
    vi.mocked(createServerSupabase).mockResolvedValue({} as never);
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await GET({
      method: 'GET',
      headers: new Headers(),
      url: 'http://localhost/api/platform/plans',
    } as never);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Platform access required');
  });

  it('denies POST to non-platform users', async () => {
    vi.mocked(createServerSupabase).mockResolvedValue({} as never);
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    const res = await POST({
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json' }),
      url: 'http://localhost/api/platform/plans',
      json: async () => ({ name: 'X', slug: 'x', price_monthly: 1, tenant_type: 'institution' }),
    } as never);
    expect(res.status).toBe(403);
  });
});
