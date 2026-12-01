import { describe, it, expect, afterEach, vi } from 'vitest';
import { getAuthCookieOptions } from '../cookie-options';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('auth cookie options', () => {
  it('uses the @supabase/ssr contract: JS-readable, lax, root, 12h', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const options = getAuthCookieOptions();
    expect(options.path).toBe('/');
    expect(options.sameSite).toBe('lax');
    expect(options.httpOnly).toBe(false);
    expect(options.maxAge).toBe(12 * 60 * 60);
    expect(options.secure).toBe(false);
  });

  it('sets Secure on a production HTTPS deployment', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.elogbook.dev');
    vi.stubEnv('CI', '');
    expect(getAuthCookieOptions().secure).toBe(true);
  });

  it('does not set Secure for the CI production build over http', () => {
    // next start runs with NODE_ENV=production in the http-matrix job while
    // the site URL is http://127.0.0.1:3000; a hard secure=true would make
    // browsers drop the cookie.
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://127.0.0.1:3000');
    vi.stubEnv('CI', 'true');
    expect(getAuthCookieOptions().secure).toBe(false);
  });

  it('does not set Secure when the deployment URL is plain http', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    vi.stubEnv('CI', '');
    expect(getAuthCookieOptions().secure).toBe(false);
  });
});
