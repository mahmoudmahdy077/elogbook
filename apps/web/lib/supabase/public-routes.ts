/**
 * Which signed-out paths the middleware lets through without a session.
 *
 * These are the marketing, recovery and self-guarding flows. Everything else
 * is tenant-scoped: the middleware resolves the caller's tenant and rejects a
 * path whose first segment is not that tenant's slug.
 *
 * The password-recovery landing page belongs here: a recovery link signs the
 * user in first, and the tenant-slug check would otherwise bounce them to the
 * dashboard before they could set a new password. The page itself still needs
 * a live session to change one (it calls updateUser).
 */

export function isLoginPath(pathname: string): boolean {
  return pathname === '/login' || pathname.startsWith('/login/');
}

export function isPublicPath(pathname: string): boolean {
  const isHomePage = pathname === '/';
  const isAuthRoute = pathname.startsWith('/auth');
  // /onboarding and /mfa are top-level, self-guarding flows that the
  // authenticated layout redirects INTO. Treating them as tenant-scoped routes
  // would bounce them back and create a redirect loop.
  const isOnboardingRoute = pathname === '/onboarding' || pathname.startsWith('/onboarding/');
  const isMfaRoute = pathname === '/mfa' || pathname.startsWith('/mfa/');
  // Public marketing/support surface: the signup funnel (pricing → signup),
  // the contact page and the swagger docs. The public API endpoints must
  // answer JSON instead of redirecting to /login.
  const isPricingRoute = pathname === '/pricing' || pathname.startsWith('/pricing/');
  const isSignupRoute = pathname === '/signup' || pathname.startsWith('/signup/');
  const isContactRoute = pathname === '/contact' || pathname.startsWith('/contact/');
  const isApiDocsRoute = pathname === '/api-docs' || pathname.startsWith('/api-docs/');
  const isLegalRoute = pathname === '/privacy' || pathname === '/terms';
  // The recovery link signs the user in and lands here; the tenant-slug guard
  // would otherwise send them to the dashboard before they can set a password.
  const isResetPasswordRoute = pathname === '/reset-password';
  // The service-worker offline page is served without a session.
  const isOfflineRoute = pathname === '/offline';
  // Published editorial pages: platform (/pub/<slug>) and tenant
  // (/p/<tenant>/<slug>) renderers only ever serve published revisions.
  const isPublicSiteRoute = pathname.startsWith('/pub/') || pathname.startsWith('/p/');
  const isPublicApiRoute =
    pathname === '/api/health' || pathname === '/api/ready' || pathname === '/api/contact' || pathname === '/api/sso/check' ||
    pathname.startsWith('/api/auth') ||
    // Bearer-authenticated native API: no session cookie exists, so the cookie
    // redirect would bounce every mobile request to /login.
    pathname.startsWith('/api/mobile/');

  return (
    isHomePage || isLoginPath(pathname) || isAuthRoute || isOnboardingRoute || isMfaRoute ||
    isPricingRoute || isSignupRoute || isContactRoute || isApiDocsRoute || isLegalRoute ||
    isResetPasswordRoute || isOfflineRoute || isPublicSiteRoute || isPublicApiRoute
  );
}
