import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * CORE loop 4 — a deactivated account must not keep reading the app.
 *
 * Deactivation normally bumps profiles.auth_epoch through the E2 trigger, so a
 * pre-deactivation token is rejected. That leaves accounts deactivated before
 * the epoch existed (epoch 0, token with no claim): getAuthContext only compared
 * epochs, so those users could still load the dashboard and cases. The account
 * state is checked explicitly now, matching requireTenantAdmin and the session
 * guard.
 */

const h = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => h.client,
}));

function makeClient(status: string | null) {
  const profile = {
    id: 'p-1',
    tenant_id: 't-1',
    role: 'resident',
    full_name: 'Rita Resident',
    specialty: null,
    onboarding_completed: true,
    auth_epoch: 0,
    status,
  };
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data:
              table === 'profiles'
                ? profile
                : { id: 't-1', slug: 'demo', name: 'Demo', tenant_type: 'institution', custom_branding: null },
            error: null,
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        maybeSingle: async () => ({ data: null, error: null }),
      }),
    }),
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: 'u-1', email: 'rita@example.org' } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { access_token: 'jwt' } }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({ data: { currentLevel: 'aal1' }, error: null })),
        listFactors: vi.fn(async () => ({ data: { all: [] }, error: null })),
      },
    },
  };
}

describe('getAuthContext account status', () => {
  const OLD_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...OLD_ENV };
  });

  afterEach(() => {
    process.env = OLD_ENV;
    vi.resetModules();
  });

  it('rejects a deactivated profile even when the token epoch still matches', async () => {
    h.client = makeClient('deactivated');
    const { getAuthContext } = await import('../supabase/auth');

    await expect(getAuthContext()).rejects.toThrow(/not active|deactivated/i);
  });

  it('allows an active profile', async () => {
    h.client = makeClient('active');
    const { getAuthContext } = await import('../supabase/auth');

    const auth = await getAuthContext();
    expect(auth.profile.id).toBe('p-1');
  });
});
