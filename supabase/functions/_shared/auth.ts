import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

const DEFAULT_ORIGINS = [
  'https://elogbook.dev',
  'https://app.elogbook.dev',
  'http://localhost:3000',
  'http://localhost:19006',
  'http://localhost:8081',
];

const ALLOWED_ORIGINS: string[] = (() => {
  const env = Deno.env.get('ALLOWED_ORIGINS');
  if (env) return env.split(',').map((o) => o.trim());
  return DEFAULT_ORIGINS;
})();

interface AuthResult {
  supabase: SupabaseClient;
  user: Awaited<ReturnType<ReturnType<typeof createClient>['auth']['getUser']>>['data']['user'];
  tenantId: string;
  role: string;
}

export interface AuthDependencies {
  /** Injectable for the offline unit test; production uses the real client. */
  createClient?: typeof createClient;
}

/**
 * Read the epoch from the access token itself. getUser() returns the current
 * GoTrue user, whose app_metadata already carries a bumped epoch; only the
 * token carries the value it was minted with, and that is what a revocation
 * check must compare. The token has already been validated by getUser().
 */
function jwtAuthEpoch(token: string): number {
  const part = token.split('.')[1];
  if (!part) return 0;
  try {
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { app_metadata?: { auth_epoch?: number | string } };
    const raw = payload.app_metadata?.auth_epoch;
    const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function profileEpoch(profile: { auth_epoch?: number | string | null }): number {
  const raw = profile.auth_epoch;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? '0'), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function getEnvVars(): { url: string; anonKey: string; serviceRoleKey: string } {
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceRoleKey) {
    throw new Error('Missing required environment variables: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY');
  }
  return { url, anonKey, serviceRoleKey };
}

export async function authenticate(
  request: Request,
  deps: AuthDependencies = {},
): Promise<AuthResult | Response> {
  let envVars: { url: string; anonKey: string; serviceRoleKey: string };
  try {
    envVars = getEnvVars();
  } catch (e) {
    return new Response(
      JSON.stringify({ error: 'Server configuration error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return new Response(
      JSON.stringify({ error: 'Missing or invalid Authorization header' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const token = authHeader.slice(7);

  const clientFactory = deps.createClient ?? createClient;
  const supabase = clientFactory(envVars.url, envVars.anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) {
    return new Response(
      JSON.stringify({ error: 'Invalid or expired token' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // Authoritative account state: the profile row, not the token claims.
  // A token stays valid after an app-level suspension or a password/role
  // change; the app shells enforce both, and the edge functions are a second
  // entry point that must enforce them too.
  const { data: profileRow, error: profileError } = await supabase
    .from('profiles')
    .select('tenant_id, role, status, auth_epoch')
    .eq('user_id', user.id)
    .maybeSingle();

  if (profileError || !profileRow) {
    return new Response(
      JSON.stringify({ error: 'Profile not found' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const profile = profileRow as {
    tenant_id?: string | null;
    role?: string | null;
    status?: string | null;
    auth_epoch?: number | string | null;
  };

  if (profile.status != null && profile.status !== 'active') {
    return new Response(
      JSON.stringify({ error: 'Account is not active' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (jwtAuthEpoch(token) !== profileEpoch(profile)) {
    return new Response(
      JSON.stringify({ error: 'Session is no longer valid' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (!profile.tenant_id) {
    return new Response(
      JSON.stringify({ error: 'User has no tenant assignment' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  if (!profile.role) {
    return new Response(
      JSON.stringify({ error: 'User has no role assignment' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  return { supabase, user, tenantId: profile.tenant_id, role: profile.role };
}

export { ALLOWED_ORIGINS };

export function corsHeaders(origin: string | null): Record<string, string> {
  const allowedOrigin = origin && ALLOWED_ORIGINS.some((o) => origin === o)
    ? origin
    : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}