import { describe, it, expect, vi, beforeEach } from 'vitest';

let planFeatures: Record<string, unknown> | null = { ai: true };
const rpc = vi.fn(async () => ({ data: { id: 'cfg-1', success: true }, error: null }));
const auditInsert = vi.fn(async () => ({ error: null }));

const serverFrom = vi.fn((table: string) => {
  if (table === 'subscriptions') {
    return {
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({
              data: planFeatures ? { subscription_plans: { features: planFeatures } } : null,
              error: null,
            })),
          })),
        })),
      })),
    };
  }
  return {};
});

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'u1' } } })) },
    from: serverFrom,
    rpc,
  })),
}));
vi.mock('@/lib/supabase/require-admin', () => ({ requireTenantAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: vi.fn() }));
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
import { POST, PUT } from '../route';

type Guard = Awaited<ReturnType<typeof requireTenantAdmin>>;
const ADMIN = {
  ok: true as const,
  profile: { id: 'p1', tenant_id: 't1' },
  user: { id: 'u1' },
} as unknown as Guard;

function request(method: 'POST' | 'PUT', body: unknown) {
  return new Request('http://localhost/api/demo/admin/ai-config', {
    method,
    headers: { 'Content-Type': 'application/json', 'content-length': '64' },
    body: JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

const ctx = { params: Promise.resolve({ tenant: 'demo' }) };

describe('admin ai-config route plan gate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    planFeatures = { ai: true };
    vi.mocked(requireTenantAdmin).mockResolvedValue(ADMIN);
    vi.mocked(createServiceRoleClient).mockReturnValue({
      from: vi.fn(() => ({ insert: auditInsert })),
    } as never);
  });

  it('allows an admin when the plan has the AI feature flag', async () => {
    const res = await POST(request('POST', { provider: 'openai', model: 'gpt-4o', api_key: 'sk-test', is_active: true }), ctx);
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('store_ai_config', expect.objectContaining({
      p_provider: 'openai',
      p_model: 'gpt-4o',
      p_api_key: 'sk-test',
      p_is_active: true,
    }));
    expect(auditInsert).toHaveBeenCalledWith(expect.objectContaining({
      tenant_id: 't1',
      user_id: 'u1',
      action: 'ai_config_upsert',
    }));
  });

  it('still accepts the legacy ai_config plan flag', async () => {
    planFeatures = { ai_config: true };
    const res = await PUT(request('PUT', { provider: 'openai', model: 'gpt-4o', is_active: false }), ctx);
    expect(res.status).toBe(200);
  });

  it('returns 503 when the plan does not include AI', async () => {
    planFeatures = { ai: false };
    const res = await POST(request('POST', { provider: 'openai', model: 'gpt-4o', api_key: 'sk-test' }), ctx);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'Not available on your plan' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns 503 when the tenant has no active subscription', async () => {
    planFeatures = null;
    const res = await POST(request('POST', { provider: 'openai', model: 'gpt-4o', api_key: 'sk-test' }), ctx);
    expect(res.status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns 400 when model is missing', async () => {
    const res = await POST(request('POST', { provider: 'openai', api_key: 'sk-test' }), ctx);
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
