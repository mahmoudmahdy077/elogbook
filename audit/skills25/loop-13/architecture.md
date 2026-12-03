# Architecture — elogbook edge functions and cron paths (SKILLS25 loop 13)

Source ref: `767c05e` (PR #60 head), branch `skills25-loop13-edge-functions`. Scope: the edge
functions `sso-callback`, `scim`, `generate-pdf`, `ai-gap-analysis`, the shared helper they use, the
web proxies that call them, and the cron RPCs scheduled through pg_cron.

## Product and principals

A multi-tenant residency logbook. The edge functions run on Supabase's Deno runtime and are called
either by the web app with the user's access token or directly with that token. Lower-trust
principals: a suspended or deactivated member holding an unexpired token, a resident calling the
supervisor-only analysis, a tenant member of another institution, and an anonymous caller of a
public function. The scheduler is the database itself (pg_cron) plus the service role, not an HTTP
caller.

## Stack and entry surfaces

| Surface | Gateway policy | Handler control |
| --- | --- | --- |
| `sso-callback` | public (manifest) | constant 503; SSO disabled |
| `scim` | non-public | constant 503; SCIM disabled |
| `generate-pdf` | non-public | bearer auth, profile identity, RLS case read, 10/min, audit rows |
| `ai-gap-analysis` | non-public | bearer auth, supervisor+, plan gate, tenant-filtered queries |
| `_shared/auth.ts` | — | GoTrue token check + profile status/epoch (this loop) |

The web proxies `apps/web/app/api/[tenant]/export-pdf` and `.../reports/gap-analysis` add a session,
epoch, tenant-slug and input check before forwarding the caller's own JWT; the edge handler repeats
the authorization because a direct invoke skips the proxy.

## Trust boundaries

1. Bearer token ↔ edge runtime: the gateway verifies the JWT signature/expiry; the handler then
   reads the profile row for status, epoch, tenant and role. The token's app_metadata is not the
   authorization source.
2. Edge handler ↔ PostgREST: every case/analysis query uses the caller's client under RLS, with the
   tenant predicate repeated. The service role is used only to insert audit rows after the export.
3. Export payload ↔ document: the PDF header identity is read from the caller's profile; the
   request's `resident_name`/`tenant` fields are ignored by `resolveExportIdentity`.
4. Scheduler ↔ database: pg_cron runs in-database. The retention, benchmark-refresh and backup-log
   RPCs are revoked from PUBLIC/anon/authenticated and granted to service_role; the AI-cache cleanup
   is SECURITY INVOKER over an RLS table.

## Controls

- `authenticate()`: `getUser(token)` (GoTrue), then profiles `(tenant_id, role, status, auth_epoch)`;
  active status, epoch equality with the token claim, tenant and role from the profile.
- `generate-pdf`: 100 case ids max, approved + tenant filter, caller profile identity, per-user
  10/min `check_rate_limit`, one `pdf_export` audit row per case, fail-closed audit.
- `ai-gap-analysis`: supervisor+ role, `is_deidentified` required, plan feature `ai`, tenant filter on
  cases, milestones and goals; no external model call.
- `sso-callback`/`scim`: no parser, no fetch, no table access, constant 503.

## Coverage limits

No local Supabase/GoTrue stack was available, so the Deno tests run with an injected client and the
DB cron grants were read from the migrations and prior pgTAP tests (p2_01, retention v4,
20261125000300) rather than re-executed locally; the PR's `deno-test` and `db-tests` jobs run them.
The production gateway's `verify_jwt` setting is hosted configuration; the manifest records the
intended policy and the handler does not rely on it.
