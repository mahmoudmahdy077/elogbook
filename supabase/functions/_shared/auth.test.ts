import { assertEquals, assert } from 'jsr:@std/assert';
import { authenticate, type AuthDependencies } from './auth.ts';

Deno.env.set('SUPABASE_URL', 'http://localhost:54321');
Deno.env.set('SUPABASE_ANON_KEY', 'anon-fixture');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-fixture');

const b64url = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function token(epoch: number): string {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({
    sub: 'user-1',
    app_metadata: { tenant_id: 'token-tenant', user_role: 'resident', auth_epoch: epoch },
  })}.sig`;
}

interface Profile {
  tenant_id: string;
  role: string;
  status: string | null;
  auth_epoch: number;
}

function clientFor(profile: Profile | null): AuthDependencies['createClient'] {
  return (() => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: 'user-1', app_metadata: { tenant_id: 'token-tenant', user_role: 'resident' } } },
        error: null,
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: profile, error: null }),
        }),
      }),
    }),
  })) as unknown as AuthDependencies['createClient'];
}

function request(tok = token(1)): Request {
  return new Request('http://function.local', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}` },
  });
}

const active: Profile = { tenant_id: 'profile-tenant', role: 'supervisor', status: 'active', auth_epoch: 1 };

Deno.test('a suspended profile is refused even with a valid token', async () => {
  const result = await authenticate(request(), { createClient: clientFor({ ...active, status: 'suspended' }) });
  assert(result instanceof Response);
  assertEquals(result.status, 403);
});

Deno.test('a token minted before an epoch bump is refused', async () => {
  const result = await authenticate(request(token(1)), {
    createClient: clientFor({ ...active, auth_epoch: 2 }),
  });
  assert(result instanceof Response);
  assertEquals(result.status, 401);
});

Deno.test('the profile is authoritative for tenant and role', async () => {
  const result = await authenticate(request(), { createClient: clientFor(active) });
  assert(!(result instanceof Response));
  assertEquals(result.tenantId, 'profile-tenant');
  assertEquals(result.role, 'supervisor');
});

Deno.test('a missing profile is refused', async () => {
  const result = await authenticate(request(), { createClient: clientFor(null) });
  assert(result instanceof Response);
  assertEquals(result.status, 403);
});

Deno.test('an active, current profile passes', async () => {
  const result = await authenticate(request(), { createClient: clientFor(active) });
  assert(!(result instanceof Response));
  assertEquals(result.tenantId, 'profile-tenant');
});

Deno.test('a missing bearer token is refused', async () => {
  const result = await authenticate(new Request('http://function.local', { method: 'POST' }));
  assertEquals(result instanceof Response, true);
  assertEquals((result as Response).status, 401);
});
