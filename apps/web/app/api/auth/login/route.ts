import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { getClientIp } from '@/lib/client-ip';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { rateLimitResponse } from '@/lib/rate-limit-redis';
import {
  checkLoginAccount,
  checkLoginIp,
  clearLoginFailures,
} from '@/lib/auth-throttle';
import { isEmailAddress, normalizeEmailAddress } from '@/lib/email-address';

/**
 * POST /api/auth/login
 *
 * Server-side password sign-in so the per-account throttle applies. The
 * browser used to call GoTrue directly, which only sees the client IP. This
 * handler:
 *  - consumes an IP bucket and a hashed-account bucket before touching GoTrue
 *  - returns one uniform failure for unknown addresses and wrong passwords
 *    (and never reads the profile on failure)
 *  - lets GoTrue do the password work for both cases, so timing is comparable
 *  - clears the account bucket on success
 */
const MAX_BODY_BYTES = 8 * 1024;
const UNIFORM_ERROR = 'Invalid email or password.';

export async function POST(request: Request) {
  const contentLength = Number.parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  }

  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const ip = getClientIp(request);
  const ipLimit = await checkLoginIp(ip);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfter);

  let body: { email?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: UNIFORM_ERROR }, { status: 400 });
  }

  const email = normalizeEmailAddress(body.email ?? '');
  const password = typeof body.password === 'string' ? body.password : '';

  if (!isEmailAddress(email) || password.length === 0 || password.length > 1024) {
    return NextResponse.json({ error: UNIFORM_ERROR }, { status: 400 });
  }

  // Account throttle: counts every attempt; a success clears the bucket.
  const accountLimit = await checkLoginAccount(email);
  if (!accountLimit.allowed) return rateLimitResponse(accountLimit.retryAfter);

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data?.user) {
    // GoTrue already spent comparable work on both branches (it verifies a
    // dummy hash for unknown addresses). Do not query the profile here: that
    // would both leak existence through timing and turn a failed login into a
    // database round trip.
    return NextResponse.json(
      { error: UNIFORM_ERROR },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await clearLoginFailures(email);

  const { data: profile } = await supabase
    .from('profiles')
    .select('tenants!inner(slug)')
    .eq('user_id', data.user.id)
    .single();

  const tenants = profile?.tenants as { slug: string } | { slug: string }[] | null | undefined;
  const slug = Array.isArray(tenants) ? tenants[0]?.slug : tenants?.slug;

  return NextResponse.json(
    { redirectUrl: slug ? `/${slug}/dashboard` : '/dashboard' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
