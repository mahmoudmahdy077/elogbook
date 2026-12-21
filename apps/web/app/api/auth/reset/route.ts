import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { getClientIp } from '@/lib/client-ip';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { rateLimitResponse } from '@/lib/rate-limit-redis';
import { checkResetAccount, checkResetIp } from '@/lib/auth-throttle';
import { isEmailAddress, normalizeEmailAddress } from '@/lib/email-address';
import { getRequestOrigin } from '@/lib/site-url';

/**
 * POST /api/auth/reset
 *
 * Self-service password reset. The response is identical for known and unknown
 * addresses, and both paths call GoTrue once, so neither the body nor the
 * timing says whether the account exists. An account bucket stops a
 * distributed probe of one mailbox; the IP bucket stops one host.
 */
const MAX_BODY_BYTES = 4 * 1024;
const UNIFORM = {
  message: 'If an account exists for that email, a reset link is on its way.',
};

export async function POST(request: Request) {
  const contentLength = Number.parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  }

  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const ip = getClientIp(request);
  const ipLimit = await checkResetIp(ip);
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.retryAfter);

  let body: { email?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'A valid email is required.' }, { status: 400 });
  }

  const email = normalizeEmailAddress(body.email ?? '');
  if (!isEmailAddress(email)) {
    return NextResponse.json({ error: 'A valid email is required.' }, { status: 400 });
  }

  const accountLimit = await checkResetAccount(email);
  if (!accountLimit.allowed) return rateLimitResponse(accountLimit.retryAfter);

  const siteUrl = getRequestOrigin(request);
  try {
    const supabase = await createServerSupabase();
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${siteUrl}/auth/callback?type=recovery`,
    });
  } catch (err) {
    // Never reflect GoTrue's answer. The uniform body already hides whether
    // the address exists; the log keeps an operator able to see an outage.
    console.error('[auth] password reset dispatch failed:', err instanceof Error ? err.message : 'unknown error');
  }

  return NextResponse.json(UNIFORM, { headers: { 'Cache-Control': 'no-store' } });
}
