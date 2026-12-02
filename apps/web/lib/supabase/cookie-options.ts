/**
 * Shared Supabase auth cookie options for server, middleware and browser.
 *
 * `httpOnly:false` is the @supabase/ssr contract: the browser client and the
 * two Realtime channels (NotificationBell, CaseComments) read the session
 * token from this cookie. Turning it on without moving auth and Realtime
 * server-side would silently break them, so the residual is documented in the
 * E2 loop 2 design instead of being flipped.
 *
 * Secure is set only for a production HTTPS deployment outside CI: `next
 * start` in the HTTP matrix runs with NODE_ENV=production over http, where a
 * hard `secure` would drop the cookie. Production (https site URL, no CI)
 * gets Secure; local and CI stay usable.
 *
 * Max-Age is 12 hours; the cookie is re-issued on every refresh, so this is a
 * sliding idle window rather than a hard session length.
 */
export interface AuthCookieOptions {
  path: string;
  sameSite: 'lax';
  httpOnly: boolean;
  maxAge: number;
  secure: boolean;
}

export const AUTH_COOKIE_MAX_AGE_SECONDS = 12 * 60 * 60;

export function getAuthCookieOptions(): AuthCookieOptions {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? '';
  const isHttps = siteUrl.startsWith('https://');
  const secure = process.env.NODE_ENV === 'production' && isHttps && process.env.CI !== 'true';

  return {
    path: '/',
    sameSite: 'lax',
    httpOnly: false,
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
    secure,
  };
}
