import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { normalizeSupabaseKey, normalizeSupabaseUrl } from '@elogbook/env/supabase-url';
import { getAuthCookieOptions } from './cookie-options';
import { jwtAuthEpoch, profileAuthEpoch } from './auth-epoch';
import { isLoginPath, isPublicPath } from './public-routes';
import {
  evaluateWebMaintenanceRequest,
  parseWebMaintenanceState,
  renderMaintenanceHtml,
} from '@/lib/maintenance/web-maintenance';

/**
 * P1.5: Defense-in-depth CSRF check for state-changing requests
 * (POST/PUT/DELETE/PATCH) in the middleware layer.
 *
 * Returns a 403 response if the Origin (or Referer fallback) does not
 * match the expected origin. This catches cross-origin requests that
 * individual route handlers might miss.
 */
function csrfGuard(request: NextRequest): NextResponse | null {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return null;
  }

  // The mobile API authenticates with a bearer token, not cookies. CSRF
  // protects ambient credentials, so it does not apply; a request without a
  // valid token is rejected by the route itself. Native fetch() typically
  // sends no Origin header, so requiring one here blocked every mobile POST.
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return null;
  }
  if (pathname.startsWith('/api/mobile/')) {
    return null;
  }

  // Signed webhook deliveries (server→server, including self-delivery) carry
  // an HMAC signature instead of a browser Origin — never CSRF-relevant.
  if (request.headers.get('x-e-logbook-signature')) {
    return null;
  }

  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  // A malformed Referer must be rejected, not thrown: `new URL()` raises on
  // garbage and would turn one bad header into a 500 on the request.
  let refererOrigin: string | null = null;
  if (referer) {
    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      refererOrigin = null;
    }
  }
  const requestOrigin = origin ?? refererOrigin;

  if (!requestOrigin) {
    return NextResponse.json(
      { error: 'Origin header required for state-changing requests' },
      { status: 403 },
    );
  }

  // Build the set of expected origins
  const expectedOrigins = new Set<string>();
  try {
    expectedOrigins.add(new URL(request.url).origin);
  } catch {
    /* ignore */
  }
  if (process.env.NEXT_PUBLIC_SITE_URL) {
    expectedOrigins.add(process.env.NEXT_PUBLIC_SITE_URL);
  }

  if (!expectedOrigins.has(requestOrigin)) {
    return NextResponse.json(
      { error: 'Cross-origin state-changing request rejected' },
      { status: 403 },
    );
  }

  return null;
}

type SupabaseEnv =
  | { ok: true; url: string; key: string }
  | { ok: false; kind: 'missing' | 'invalid'; reason: string };

/**
 * One log line per edge isolate is enough to diagnose a bad deployment
 * value; logging it per request would flood the runtime logs.
 */
let warnedUnusableEnv = false;

function getEnvVars(): SupabaseEnv {
  const urlResult = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!urlResult.ok) {
    return { ok: false, kind: urlResult.kind, reason: urlResult.reason };
  }

  const key = normalizeSupabaseKey(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (!key) {
    return { ok: false, kind: 'missing', reason: 'NEXT_PUBLIC_SUPABASE_ANON_KEY is not set' };
  }

  return { ok: true, url: urlResult.url, key };
}

async function getUserTenantSlug(
  supabase: ReturnType<typeof createServerClient>,
  userId: string,
): Promise<{ slug: string; role: string; authEpoch: number } | null> {
  const { data } = await supabase
    .from('profiles')
    .select('role, tenant_id, auth_epoch, tenants!inner(slug)')
    .eq('user_id', userId)
    .single();

  if (!data) return null;

  const tenants = data.tenants as unknown as { slug: string } | null;
  return { slug: tenants?.slug ?? '', role: data.role, authEpoch: profileAuthEpoch(data) };
}

/**
 * Platform-wide web maintenance gate. Reads the public state RPC on every
 * request and enforces full/read-only centrally before auth or routing, so
 * route handlers cannot be hit directly while maintenance is active.
 *
 * Exemptions (handled by evaluateWebMaintenanceRequest): /api/health,
 * /api/ready, and the /platform + /api/platform operator paths. A state-read
 * failure fails open (logged) so a transient database blip does not turn into
 * a total outage; auth and tenant guards still run normally.
 */
async function webMaintenanceResponse(
  supabase: ReturnType<typeof createServerClient>,
  request: NextRequest,
): Promise<NextResponse | null> {
  if (typeof (supabase as { rpc?: unknown }).rpc !== 'function') return null;
  try {
    const { data, error } = await supabase.rpc('get_web_maintenance_state');
    if (error || !data) return null;
    const state = parseWebMaintenanceState(data);
    const decision = evaluateWebMaintenanceRequest(state, {
      method: request.method,
      pathname: request.nextUrl.pathname,
    });
    if (decision.action === 'allow') return null;

    if (decision.isApi) {
      const headers: Record<string, string> = {};
      if (decision.status === 503) headers['Retry-After'] = '120';
      return NextResponse.json(
        {
          error: decision.error,
          code: decision.code,
          maintenance: { mode: state.mode, expires_at: state.expiresAt },
        },
        { status: decision.status, headers },
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    };
    if (decision.status === 503) headers['Retry-After'] = '120';
    return new NextResponse(renderMaintenanceHtml(decision.message), {
      status: decision.status,
      headers,
    });
  } catch (error) {
    console.error(
      '[proxy] maintenance check failed open:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return null;
  }
}

function clearAuthCookies(
  response: NextResponse,
  request: NextRequest,
): NextResponse {
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith('sb-') && cookie.name.includes('-auth-token')) {
      response.cookies.delete(cookie.name);
    }
  }
  return response;
}

export async function updateSession(request: NextRequest) {
  const env = getEnvVars();

  // If Supabase env vars aren't configured, just pass the request
  // through without session management. The page-level auth checks
  // will redirect to /login as needed.
  //
  // If they are configured but unusable (e.g. a quoted paste, or a URL
  // without https://), createServerClient() throws inside middleware — the
  // request never reaches a route and every dynamic route answers 500 with
  // MIDDLEWARE_INVOCATION_FAILED. Degrade instead: skip session handling,
  // name the cause in one log line and in a response header, and let the
  // page-level checks decide. The alternative is an opaque full outage.
  if (!env.ok) {
    if (env.kind === 'invalid') {
      if (!warnedUnusableEnv) {
        warnedUnusableEnv = true;
        console.error(
          `[proxy] Supabase env unusable, session handling disabled: ${env.reason}`,
        );
      }
      const degraded = NextResponse.next({ request });
      degraded.headers.set('x-elogbook-env', 'supabase-url-invalid');
      return degraded;
    }
    return NextResponse.next({ request });
  }

  // P1.5: CSRF guard for state-changing requests (POST/PUT/DELETE/PATCH)
  const csrfResponse = csrfGuard(request);
  if (csrfResponse) return csrfResponse;

  const { url, key } = env;

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookieOptions: getAuthCookieOptions(),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  // Maintenance applies to every route the proxy handles, including public
  // pages and APIs. Health probes and the platform operator area stay open.
  const maintenanceResponse = await webMaintenanceResponse(supabase, request);
  if (maintenanceResponse) return maintenanceResponse;

  // Don't run session logic on the home page or static assets: the public path
  // list lives in ./public-routes so it can be tested on its own.
  const pathname = request.nextUrl.pathname;
  const isLoginPage = isLoginPath(pathname);
  const isPublicRoute = isPublicPath(pathname);

  // Only call getUser() for non-public routes (saves a network
  // round-trip on every static page load).
  if (isPublicRoute) {
    // For /login specifically, check if user is already logged in
    // and redirect to their dashboard. For other public routes,
    // just pass through.
    if (isLoginPage) {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const info = await getUserTenantSlug(supabase, user.id);
          // A stale-epoch session must not bounce between /login and the
          // dashboard; clear it and let the login page render.
          const { data: { session: staleSession } } = await supabase.auth.getSession();
          if (info && info.authEpoch !== jwtAuthEpoch(staleSession?.access_token)) {
            try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* best effort */ }
            return supabaseResponse;
          }
          const slug = info?.slug ?? 'default';
          return NextResponse.redirect(new URL(`/${slug}/dashboard`, request.url));
        }
      } catch {
        // If getUser() fails (e.g. no session cookie), just show /login
      }
    }
    return supabaseResponse;
  }

  // Non-public route: check auth
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const redirectUrl = new URL('/login', request.url);
    redirectUrl.searchParams.set('next', pathname + request.nextUrl.search);
    return NextResponse.redirect(redirectUrl);
  }

  // User is authenticated — check tenant scope.
  // API routes carry their own auth (per-route getAuthContext / service
  // checks); their first path segment is literally "api", which would
  // always mismatch the tenant slug and 307 every cookie-authenticated
  // API mutation to the dashboard. Skip scope enforcement here — the
  // handlers enforce tenant scoping themselves (and RLS backstops it).
  const segments = pathname.split('/').filter(Boolean);
  // T17: /platform is the operator area, never a tenant slug. Auth is still
  // required above; the platform layout enforces registry authority itself.
  if (!pathname.startsWith('/api/') && segments[0] !== 'platform') {
    const urlTenantSlug = segments[0];

    if (urlTenantSlug) {
      const info = await getUserTenantSlug(supabase, user.id);
      // Fail closed: a missing profile/tenant used to skip this check
      // entirely, letting a user walk into any tenant's URL. No identity
      // mapping means no tenant access.
      if (!info) {
        return NextResponse.redirect(new URL('/login', request.url));
      }
      const { data: { session: epochSession } } = await supabase.auth.getSession();
      if (info.authEpoch !== jwtAuthEpoch(epochSession?.access_token)) {
        // Role/tenant/status changed after this token was minted. Reject it
        // here (no extra profile read: reuse the tenant lookup) and clear the
        // auth cookies on the redirect.
        try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* best effort */ }
        return clearAuthCookies(
          NextResponse.redirect(new URL('/login', request.url)),
          request,
        );
      }
      if (info.slug !== urlTenantSlug) {
        return NextResponse.redirect(
          new URL(`/${info.slug || 'default'}/dashboard`, request.url),
        );
      }
    }
  }

  const isAdminRoute =
    segments[1] === 'admin' || (segments[0] === 'api' && segments[2] === 'admin');

  // PHI-bearing endpoints reachable by director+ without the admin prefix. A
  // director signed in at AAL1 could export or reveal patient data directly;
  // treat them like admin routes for the second-factor check.
  const isSensitivePhiRoute =
    segments[0] === 'api' &&
    (pathname.endsWith('/audit/export') ||
      pathname.endsWith('/compliance/export') ||
      pathname.endsWith('/reports/webads') ||
      pathname.endsWith('/export-pdf') ||
      pathname.endsWith('/phi-reveal') ||
      pathname.endsWith('/approvals/action'));

  if (isAdminRoute || isSensitivePhiRoute) {
    // getAuthenticatorAssuranceLevel decodes the JWT aal claim; a stored
    // session object does not reliably carry `aal`, and the old check skipped
    // the whole block when it was absent (the factor-less fall-through).
    let aal = 'aal1';
    try {
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      aal = aalData?.currentLevel ?? 'aal1';
    } catch {
      aal = 'aal1';
    }

    // Only privileged roles need MFA here. Residents legitimately call
    // sensitive routes (PDF export, approvals action); the per-route guard
    // still enforces role. One profile read only while the caller is at AAL1.
    let role = 'resident';
    if (aal !== 'aal2') {
      try {
        const { data: roleRow } = await supabase
          .from('profiles')
          .select('role')
          .eq('user_id', user!.id)
          .maybeSingle();
        role = (roleRow as { role?: string } | null)?.role ?? 'resident';
      } catch {
        role = 'resident';
      }
    }

    if (aal !== 'aal2' && ['director', 'institution_admin', 'admin'].includes(role)) {
      let hasVerifiedMfa = false;
      try {
        const { data: mfaData } = await supabase.auth.mfa.listFactors();
        hasVerifiedMfa = mfaData?.all?.some((f) => f.status === 'verified') ?? false;
      } catch {
        hasVerifiedMfa = false;
      }

      const code = hasVerifiedMfa ? 'mfa_required' : 'mfa_enrollment_required';
      if (pathname.startsWith('/api/')) {
        // A redirect would hand the client an HTML page; API callers need a
        // machine-readable refusal.
        return NextResponse.json(
          {
            error: hasVerifiedMfa ? 'MFA verification required' : 'MFA enrollment required',
            code,
          },
          { status: 403 },
        );
      }
      const target = hasVerifiedMfa ? '/mfa/verify' : '/mfa/enroll';
      const mfaUrl = new URL(target, request.url);
      mfaUrl.searchParams.set('next', pathname + request.nextUrl.search);
      return NextResponse.redirect(mfaUrl);
    }
  }

  return supabaseResponse;
}