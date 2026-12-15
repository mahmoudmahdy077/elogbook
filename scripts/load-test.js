/**
 * k6 load test script for SC-014 / E5 concurrency validation.
 * Read-only targets: /api/health, /login, /{tenant}/dashboard, /{tenant}/cases
 *
 * Run (local, default target http://127.0.0.1:3000):
 *   k6 run scripts/load-test.js
 * Environment variables (never commit or print secrets):
 *   K6_HOST / K6_BASE_URL  target base URL (default http://127.0.0.1:3000)
 *   K6_TENANT              tenant slug (default demo)
 *   K6_COOKIE              Supabase session cookie for authenticated pages
 *   K6_TOKEN               optional bearer token
 *   K6_ALLOW_PREVIEW=1     required to target a preview host; production is blocked
 */

import http from 'k6/http';
import { check } from 'k6';

const ALLOW_PREVIEW = __ENV.K6_ALLOW_PREVIEW === '1';

// Hard safety guard: localhost/127.0.0.1 only unless K6_ALLOW_PREVIEW=1 AND
// the hostname is explicitly a preview host. Production targets are refused.
function assertSafeTarget(rawUrl) {
  const value = String(rawUrl || '');
  const match = /^(https?):\/\/([^/?#]+)/i.exec(value);
  if (!match) {
    throw new Error(`Refusing to run: K6_HOST must be an http(s) URL, got "${value}"`);
  }
  const protocol = match[1].toLowerCase();
  const authority = match[2];
  if (authority.indexOf('@') !== -1) {
    throw new Error('Refusing to run: credentials in the target URL are not allowed');
  }
  let host;
  if (authority.charAt(0) === '[') {
    const end = authority.indexOf(']');
    host = end > 0 ? authority.slice(1, end) : '';
  } else {
    host = authority.split(':')[0];
  }
  host = host.toLowerCase();
  if (!host) {
    throw new Error('Refusing to run: could not determine the target hostname');
  }
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const isPreviewHost =
    host.indexOf('preview') !== -1 ||
    (host.slice(-11) === '.vercel.app' && host.indexOf('-git-') !== -1);
  const isKnownProduction = host === 'elogbook.vercel.app' || host === 'elogbook.app';

  if (!isLocal) {
    if (!ALLOW_PREVIEW) {
      throw new Error(
        `Refusing to load-test non-local host "${host}". Only localhost/127.0.0.1 are allowed by default; ` +
          'set K6_ALLOW_PREVIEW=1 to target an explicitly marked preview host. Production targets are blocked.'
      );
    }
    if (!isPreviewHost || isKnownProduction) {
      throw new Error(
        `Refusing to load-test host "${host}": K6_ALLOW_PREVIEW=1 only permits preview hosts ` +
          '(hostname containing "preview" or a Vercel git preview like *-git-*.vercel.app). Production targets are blocked.'
      );
    }
    if (protocol !== 'https') {
      throw new Error(`Refusing to load-test preview host "${host}" over ${protocol}; preview targets must use https`);
    }
  }
  return value.replace(/\/+$/, '');
}

const HOST = assertSafeTarget(__ENV.K6_HOST || __ENV.K6_BASE_URL || 'http://127.0.0.1:3000');
const TOKEN = __ENV.K6_TOKEN || '';
const COOKIE = __ENV.K6_COOKIE || '';
const TENANT = encodeURIComponent(__ENV.K6_TENANT || 'demo');

export const options = {
  stages: [
    { duration: '1m', target: 100 },
    { duration: '2m', target: 100 },
    { duration: '1m', target: 500 },
    { duration: '3m', target: 500 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
};

function headers(auth) {
  const h = { Accept: 'text/html,application/json' };
  if (auth) {
    if (COOKIE) h.Cookie = COOKIE;
    if (TOKEN) h.Authorization = `Bearer ${TOKEN}`;
  }
  return h;
}

const endpoints = [
  { name: 'health', url: `${HOST}/api/health`, auth: false },
  { name: 'login_page', url: `${HOST}/login`, auth: false },
  { name: 'dashboard_page', url: `${HOST}/${TENANT}/dashboard`, auth: true },
  { name: 'cases_page', url: `${HOST}/${TENANT}/cases`, auth: true },
];

export default function () {
  const target = endpoints[Math.floor(Math.random() * endpoints.length)];
  const res = http.get(target.url, {
    headers: headers(target.auth),
    redirects: 0,
    tags: { endpoint: target.name },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'response time < 500ms': (r) => r.timings.duration < 500,
  });
}
