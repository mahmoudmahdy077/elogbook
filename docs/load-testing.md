# Load Testing — E-Logbook Enterprise

Load tests are **local or preview only**. Production load testing is prohibited,
and both k6 scripts enforce a safety guard that refuses to run against any host
other than `localhost` / `127.0.0.1` / `::1` unless the host is explicitly marked
as a preview (`K6_ALLOW_PREVIEW=1` plus a hostname containing `preview` or a
Vercel git-preview hostname `*-git-*.vercel.app`). Known production hosts are
always blocked.

## Prerequisites

```bash
# macOS
brew install k6

# Linux (deb/rpm)
sudo apt install k6
# or download from https://k6.io/docs/get-started/installation/

# Verify
k6 version
```

## Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `K6_BASE_URL` | `http://127.0.0.1:3000` | Target base URL for `tests/load/smoke-test.js` |
| `K6_HOST` | `K6_BASE_URL` or `http://127.0.0.1:3000` | Target base URL for `scripts/load-test.js` |
| `K6_TENANT` | `demo` | Tenant slug used in authenticated page paths |
| `K6_COOKIE` | *(empty)* | Supabase session cookie for authenticated pages |
| `K6_TOKEN` | *(empty)* | Optional bearer token (sent as `Authorization` when set) |
| `K6_SCENARIO` | `all` | `smoke-test.js` scenario: `all`, `smoke`, `load100`, `load500` |
| `K6_ALLOW_PREVIEW` | *(unset)* | Must be `1` to allow a preview host |

Never commit, paste into issue trackers, or print cookies/tokens. Capturing a
cookie must be done only from a local or preview signed-in session.

Authenticated pages (`/{tenant}/dashboard`, `/{tenant}/cases`) authenticate
with Supabase session cookies, not bearer tokens. Capture the `sb-*-auth-token`
cookie from a signed-in local/preview browser session and pass it via
`K6_COOKIE`. Without it those checks receive a redirect and fail their expected
200 status — the test does not fake a pass.

## Quick Start (local)

```bash
# Smoke test (5 concurrent users, 30s)
k6 run tests/load/smoke-test.js -e K6_SCENARIO=smoke

# Load test at 100 concurrent users (~4 min)
k6 run tests/load/smoke-test.js -e K6_SCENARIO=load100 -e K6_COOKIE='<session-cookie>'

# Load test at 500 concurrent users (~6 min)
k6 run tests/load/smoke-test.js -e K6_SCENARIO=load500 -e K6_COOKIE='<session-cookie>'

# Full suite (smoke → 100 VUs → 500 VUs, ~10.5 min)
k6 run tests/load/smoke-test.js -e K6_COOKIE='<session-cookie>'

# Concurrency validation script (ramps 100 → 500 VUs)
k6 run scripts/load-test.js -e K6_TENANT=demo -e K6_COOKIE='<session-cookie>'
```

## Against a Preview Target

Only with an explicitly marked preview host (for example
`https://elogbook-preview.vercel.app` or a Vercel git preview
`https://elogbook-git-branch-team.vercel.app`):

```bash
k6 run tests/load/smoke-test.js \
  -e K6_BASE_URL=https://<preview-host> \
  -e K6_ALLOW_PREVIEW=1 \
  -e K6_TENANT=<tenant-slug> \
  -e K6_COOKIE='<preview-session-cookie>'
```

Any non-local host without `K6_ALLOW_PREVIEW=1`, or any host that is not a
preview hostname (including production), aborts before any request is sent.

## Scenarios (`tests/load/smoke-test.js`)

| Scenario | VUs | Duration | Purpose |
|----------|-----|----------|---------|
| `smoke` | 5 | 30s | Quick sanity check |
| `load_100` | 0→100→0 | 4m (1m ramp + 2m steady + 1m ramp down) | E5 concurrency at 100 users |
| `load_500` | 0→500→0 | 6m (2m ramp + 3m steady + 1m ramp down) | E5 concurrency at 500 users |

`scripts/load-test.js` ramps 0→100 (1m), holds 2m, ramps to 500 (1m), holds
3m, ramps to 0 (1m).

## Endpoints Tested (read-only)

| Endpoint | Method | Auth | Notes |
|----------|--------|------|-------|
| `/api/health` | GET | No | Liveness probe, no DB I/O |
| `/login` | GET | No | Public login page |
| `/{tenant}/dashboard` | GET | Yes (session cookie) | Authenticated dashboard page |
| `/{tenant}/cases` | GET | Yes (session cookie) | Authenticated cases list page |

The harness intentionally does not POST to mutating routes such as
`/api/{tenant}/approvals/action`; load tests are read-only. `redirects: 0` is
set so missing/expired auth produces a visible 3xx failure rather than a
silently followed redirect landing on a 200 login page.

## Thresholds (Fail Criteria)

| Metric | Threshold |
|--------|-----------|
| P95 response time | < 500ms |
| P99 response time (`smoke-test.js`) | < 2000ms |
| Error rate | < 1% |

## Interpreting Results

```
✓ health status 200 — endpoint returned 200
✓ dashboard page status 200 — authenticated dashboard loaded
✗ cases page status 200 — missing/expired cookie or server error under load

checks.........................: 95.45% ✓ 4200  ✗ 200
http_req_duration..............: avg=245ms min=12ms med=180ms max=... p(95)=450ms p(99)=1200ms
http_reqs......................: 5000 1000/s
vus............................: 500 min=0 max=500
```

Key metrics:
- `http_req_duration avg/med/max/p95` — response times
- `http_reqs` — throughput
- `checks` — pass/fail ratio
- `vus` — concurrency level
- `errors` — custom error rate from `smoke-test.js`

Record the target environment (local/preview URL), git SHA, scenario, VUs,
p95/p99, error rate and any 429/403 limits observed in the loop evidence file.

## Performance Budget

| Metric | Budget | Action if exceeded |
|--------|--------|--------------------|
| P95 response time | < 500ms | Optimize slow queries, add indexes |
| Error rate | < 1% | Fix failing endpoints, increase resources |
| Throughput | > 500 req/s | Add connection pooling, scale horizontally |
| Memory leak | < 5% over 5 min | Profile heap, fix retained objects |

## CI Integration (preview, non-blocking)

```yaml
- name: Load test (preview, smoke)
  if: env.PREVIEW_URL != ''
  run: |
    k6 run tests/load/smoke-test.js \
      -e K6_BASE_URL=${{ env.PREVIEW_URL }} \
      -e K6_ALLOW_PREVIEW=1 \
      -e K6_SCENARIO=smoke \
      -e K6_TENANT=${{ env.PREVIEW_TENANT }} \
      -e K6_COOKIE="${{ secrets.PREVIEW_SESSION_COOKIE }}"
  continue-on-error: true
```

The script itself refuses production even if `PREVIEW_URL` is misconfigured.

## Notes

- k6 tests HTTP responses only; it does not execute client-side JavaScript or
  measure browser rendering (p75 page timings need a browser harness).
- Rate limiting and CSRF may cause 429/403 responses under load — document them
  as observed limits rather than hiding them.
