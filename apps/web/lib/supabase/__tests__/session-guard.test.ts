import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { enforceSessionEpoch } from '../session-guard';

function jwt(epoch: number): string {
  const payload = Buffer.from(JSON.stringify({ app_metadata: { auth_epoch: epoch } })).toString('base64url');
  return `header.${payload}.signature`;
}

function client({ aalThrows }: { aalThrows: boolean }) {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: 'u1' } } }),
      getSession: async () => ({ data: { session: { access_token: jwt(0) } } }),
      signOut: async () => ({ error: null }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => {
          if (aalThrows) throw new Error('auth service down');
          return { data: { currentLevel: 'aal1' } };
        },
        listFactors: async () => ({ data: { all: [] } }),
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: { id: 'p1', tenant_id: 't1', role: 'director', status: 'active', auth_epoch: 0 },
            error: null,
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

describe('enforceSessionEpoch MFA fail-closed', () => {
  it('rejects a privileged caller when the AAL lookup throws', async () => {
    const res = await enforceSessionEpoch(client({ aalThrows: true }), { id: 'u1' });
    expect(res?.status).toBe(403);
    const body = await res?.json();
    expect(body.code).toBe('mfa_enrollment_required');
  });

  it('allows an epoch-only guard to skip the MFA requirement', async () => {
    const res = await enforceSessionEpoch(client({ aalThrows: true }), { id: 'u1' }, { requireMfa: false });
    expect(res).toBeNull();
  });
});
