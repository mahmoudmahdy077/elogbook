// k6 load test — E-Logbook Enterprise (E5: 100 / 500 concurrent virtual users)
// Read-only targets: GET /api/health, GET /login, GET /{tenant}/dashboard, GET /{tenant}/cases
//
// Run against local (default: http://127.0.0.1:3000):
//   k6 run tests/load/smoke-test.js
// Run a single scenario:
//   k6 run tests/load/smoke-test.js -e K6_SCENARIO=load100
// Authenticated pages use Supabase session cookies, not bearer tokens. Pass a
// cookie captured from a signed-in local/preview browser session:
//   -e K6_COOKIE='sb-<ref>-auth-token=...'
// Optional bearer token (sent as Authorization when provided):
//   -e K6_TOKEN=<jwt>
// Never commit cookies or tokens.
// Preview (explicit opt-in; non-local hosts are refused by default):
//   k6 run tests/load/smoke-test.js -e K6_BASE_URL=https://<preview-host> -e K6_ALLOW_PREVIEW=1
// Install: https://k6.io/docs/get-started/installation/

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const errorRate = new Rate('errors');
const apiLatency = new Trend('api_latency');

const ALLOW_PREVIEW = __ENV.K6_ALLOW_PREVIEW === '1';

// Hard safety guard: refuse anything other than localhost/127.0.0.1 unless
// K6_ALLOW_PREVIEW=1 AND the hostname is a preview host. Production is blocked.
function assertSafeTarget(rawUrl) {
  const value = String(rawUrl || '');
  const match = /^(https?):\/\/([^/?#]+)/i.exec(value);
  if (!match) {
    throw new Error(`Refusing to run: K6_BASE_URL must be an http(s) URL, got "${value}"`);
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

const BASE_URL = assertSafeTarget(__ENV.K6_BASE_URL || 'http://127.0.0.1:3000');
const TENANT = encodeURIComponent(__ENV.K6_TENANT || 'demo');
const AUTH_TOKEN = __ENV.K6_TOKEN || '';
const AUTH_COOKIE = __ENV.K6_COOKIE || '';

if (AUTH_COOKIE) {
  console.warn('Using K6_COOKIE for authenticated page requests (value not printed).');
} else {
  console.warn(
    'K6_COOKIE is not set: authenticated page requests will redirect to /login and fail their 200 checks.'
  );
}

const SELECTED = (__ENV.K6_SCENARIO || 'all').toLowerCase();
const VALID_SCENARIOS = ['all', 'smoke', 'load100', 'load-100', 'load500', 'load-500'];
if (VALID_SCENARIOS.indexOf(SELECTED) === -1) {
  throw new Error(`Invalid K6_SCENARIO "${SELECTED}". Use one of: all, smoke, load100, load500`);
}
const wantsSmoke = SELECTED === 'all' || SELECTED === 'smoke';
const wantsLoad100 = SELECTED === 'all' || SELECTED === 'load100' || SELECTED === 'load-100';
const wantsLoad500 = SELECTED === 'all' || SELECTED === 'load500' || SELECTED === 'load-500';

const scenarios = {};
let cursor = 0;
if (wantsSmoke) {
  scenarios.smoke = {
    executor: 'constant-vus',
    vus: 5,
    duration: '30s',
    startTime: `${cursor}s`,
    tags: { scenario: 'smoke' },
  };
  cursor += 30;
}
if (wantsLoad100) {
  scenarios.load_100 = {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '1m', target: 100 },
      { duration: '2m', target: 100 },
      { duration: '1m', target: 0 },
    ],
    startTime: `${cursor}s`,
    tags: { scenario: 'load_100' },
  };
  cursor += 240;
}
if (wantsLoad500) {
  scenarios.load_500 = {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '2m', target: 500 },
      { duration: '3m', target: 500 },
      { duration: '1m', target: 0 },
    ],
    startTime: `${cursor}s`,
    tags: { scenario: 'load_500' },
  };
  cursor += 360;
}

export const options = {
  thresholds: {
    http_req_duration: ['p(95)<500', 'p(99)<2000'],
    errors: ['rate<0.01'],
  },
  scenarios,
};

function authHeaders() {
  const headers = { Accept: 'text/html,application/json' };
  if (AUTH_COOKIE) headers.Cookie = AUTH_COOKIE;
  if (AUTH_TOKEN) headers.Authorization = `Bearer ${AUTH_TOKEN}`;
  return headers;
}

function recordResponse(res, endpoint, checks) {
  check(res, checks);
  errorRate.add(res.status !== 200);
  apiLatency.add(res.timings.duration);
}

export default function () {
  // Public liveness endpoint (no auth).
  let res = http.get(`${BASE_URL}/api/health`, {
    headers: { Accept: 'application/json' },
    tags: { endpoint: 'health' },
  });
  recordResponse(res, 'health', {
    'health status 200': (r) => r.status === 200,
  });
  sleep(1);

  // Public login page (no auth, no session cookie).
  res = http.get(`${BASE_URL}/login`, {
    headers: { Accept: 'text/html' },
    redirects: 0,
    tags: { endpoint: 'login_page' },
  });
  recordResponse(res, 'login_page', {
    'login page status 200': (r) => r.status === 200,
  });
  sleep(1);

  // Authenticated dashboard page (Supabase session cookie required).
  res = http.get(`${BASE_URL}/${TENANT}/dashboard`, {
    headers: authHeaders(),
    redirects: 0,
    tags: { endpoint: 'dashboard_page' },
  });
  recordResponse(res, 'dashboard_page', {
    'dashboard page status 200': (r) => r.status === 200,
  });
  sleep(2);

  // Authenticated cases list page (Supabase session cookie required).
  res = http.get(`${BASE_URL}/${TENANT}/cases`, {
    headers: authHeaders(),
    redirects: 0,
    tags: { endpoint: 'cases_page' },
  });
  recordResponse(res, 'cases_page', {
    'cases page status 200': (r) => r.status === 200,
  });
  sleep(2);
}
