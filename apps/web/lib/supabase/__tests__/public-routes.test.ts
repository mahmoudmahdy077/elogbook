import { describe, it, expect } from 'vitest';
import { isPublicPath, isLoginPath } from '../public-routes';

describe('middleware public paths', () => {
  it('lets the sign-in, signup, onboarding, MFA and legal pages through', () => {
    for (const path of ['/', '/login', '/login/sso', '/signup', '/onboarding', '/mfa/enroll', '/mfa/verify', '/pricing', '/terms', '/privacy', '/auth/callback']) {
      expect(isPublicPath(path), path).toBe(true);
    }
  });

  it('lets a password-recovery landing page through', () => {
    expect(isPublicPath('/reset-password')).toBe(true);
  });

  it('lets published platform and tenant editorial pages through', () => {
    expect(isPublicPath('/pub/institution-handbook')).toBe(true);
    expect(isPublicPath('/p/cairo-hospital/about-us')).toBe(true);
  });

  it('keeps tenant and platform pages behind the session and the tenant check', () => {
    for (const path of ['/demo/dashboard', '/demo/cases', '/platform', '/settings', '/reset-password/../demo']) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });

  it('recognises the sign-in path for the already-signed-in redirect', () => {
    expect(isLoginPath('/login')).toBe(true);
    expect(isLoginPath('/login/sso')).toBe(true);
    expect(isLoginPath('/login-other')).toBe(false);
  });
});
