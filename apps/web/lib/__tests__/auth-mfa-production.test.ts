import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * E2 loop 6 — MFA must fail closed in production.
 *
 * The boot gate rejects DISABLE_MFA=true in production (packages/env). This
 * suite proves the request-time decision does not rely on the boot gate
 * having run: a production process that somehow holds DISABLE_MFA=true must
 * still require AAL2 for a privileged role.
 */

const h = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => h.client,
}));

function makeClient(opts: { aal?: 'aal1' | 'aal2'; factors?: { status: string }[] } = {}) {
  const profile = {
    id: 'p-1',
    tenant_id: 't-1',
    role: 'director',
    full_name: 'Program Director',
    specialty: null,
    onboarding_completed: true,
    auth_epoch: 0,
  };
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data:
              table === 'profiles'
                ? profile
                : { id: 't-1', slug: 'demo', name: 'Demo Hospital', tenant_type: 'institution', custom_branding: null },
            error: null,
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        maybeSingle: async () => ({ data: null, error: null }),
      }),
    }),
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: 'u-1', email: 'director@example.org' } }, error: null })),
      getSession: vi.fn(async () => ({ data: { session: { access_token: 'jwt' } }, error: null })),
      signOut: vi.fn(async () => ({ error: null })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel: opts.aal ?? 'aal1' },
          error: null,
        })),
        listFactors: vi.fn(async () => ({ data: { all: opts.factors ?? [] }, error: null })),
      },
    },
  };
}

describe('getAuthContext MFA decision in production', () => {
  const OLD_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...OLD_ENV };
    vi.stubEnv('DISABLE_MFA', '');
    h.client = makeClient();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = OLD_ENV;
    vi.resetModules();
  });

  it('still requires AAL2 for a director when production carries DISABLE_MFA=true', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DISABLE_MFA', 'true');

    const { getAuthContext } = await import('../supabase/auth');
    const auth = await getAuthContext();

    expect(auth.aal).toBe('aal1');
    expect(auth.mfaRequired).toBe(true);
    expect(auth.mfaEnrolled).toBe(false);
  });

  it('keeps the documented local-dev bypass outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DISABLE_MFA', 'true');

    const { getAuthContext } = await import('../supabase/auth');
    const auth = await getAuthContext();

    expect(auth.mfaRequired).toBe(false);
  });
});
