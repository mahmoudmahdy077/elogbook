import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getRequestOrigin } from '../site-url';

describe('getRequestOrigin', () => {
  const oldSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://retired-deploy.vercel.app';
  });

  afterEach(() => {
    if (oldSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = oldSiteUrl;
  });

  it('prefers the caller host over a stale NEXT_PUBLIC_SITE_URL', () => {
    const request = {
      url: 'https://internal.vercel.local/auth/signout',
      headers: new Headers({
        host: 'elogbook-web.vercel.app',
        'x-forwarded-host': 'elogbook-web.vercel.app',
        'x-forwarded-proto': 'https',
      }),
    } as unknown as Request;
    expect(getRequestOrigin(request)).toBe('https://elogbook-web.vercel.app');
  });

  it('uses the first forwarded host and protocol when proxies append values', () => {
    const request = {
      url: 'https://internal.vercel.local/auth/signout',
      headers: new Headers({
        host: 'internal',
        'x-forwarded-host': 'elogbook-web.vercel.app, proxy.internal',
        'x-forwarded-proto': 'https, http',
      }),
    } as unknown as Request;
    expect(getRequestOrigin(request)).toBe('https://elogbook-web.vercel.app');
  });

  it('defaults localhost hosts to http', () => {
    const request = {
      url: 'https://internal.vercel.local/auth/signout',
      headers: new Headers({ host: 'localhost:3000' }),
    } as unknown as Request;
    expect(getRequestOrigin(request)).toBe('http://localhost:3000');
  });

  it('falls back to the request URL when no host header is present', () => {
    const request = {
      url: 'https://elogbook-web.vercel.app/auth/signout',
      headers: new Headers(),
    } as unknown as Request;
    expect(getRequestOrigin(request)).toBe('https://elogbook-web.vercel.app');
  });
});
