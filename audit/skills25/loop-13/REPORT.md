# Edge functions and cron paths — security audit report (SKILLS25 loop 13)

Target: `mahmoudmahdy077/elogbook` at `767c05e`, branch `skills25-loop13-edge-functions`. Scoped
standard profile. 14 coverage units; both validators exit 0.

## Result

| Verdict | Count | Items |
| --- | --- | --- |
| confirmed | 1 | edge bearer auth skipped profile status and session epoch |
| needs_validation | 1 | ai-gap-analysis raw error text |
| rejected | 5 | PDF id IDOR, backup-log RPC, AI-cache cleanup, SSO/SCIM stubs, cross-tenant resident |

## Confirmed

**F1 (medium) — a suspended profile or a revoked session could still invoke the edge functions.**
`_shared/auth.ts` trusted `getUser()`'s token and `user.app_metadata` for tenant and role and never
read `profiles.status` or `auth_epoch`. The web and mobile shells block a suspended account and
reject a token minted before a password/role/tenant change; a direct POST to `generate-pdf` or
`ai-gap-analysis` skipped both. Fixed in the shared helper: read the profile, require
`status = active`, require the token's `auth_epoch` to equal `profiles.auth_epoch`, and take tenant
and role from the profile.

- Red: `deno test supabase/functions/_shared/auth.test.ts` on the base — 3 of 6 failed (suspended
  accepted, stale epoch accepted, token tenant used instead of the profile's).
- Green: 6 passed after the fix. The test is wired into the `deno-test` CI inventory.

## Needs validation

**F2 — `ai-gap-analysis` returns `err.message` in its 500 body.** The exact internal text that can be
induced (URL, library, table) is not established without a local stack; validate by forcing a client
or DB failure and inspecting the body. The PDF function already uses constant messages.

## Rejected

- **PDF case-id IDOR.** The query runs as the caller under RLS with a tenant and approved filter; a
  resident gets no rows for another resident's ids, a supervisor is a tenant reader by design.
- **Backup-log RPC public.** `log_backup_run` is revoked from PUBLIC/anon and granted to service_role
  in 20261125000300.
- **AI-cache cleanup public.** SECURITY INVOKER over an RLS table; an outside call only removes
  expired rows its policies allow.
- **SSO/SCIM stubs unauthenticated.** Constant 503, no parser, no fetch, no data.
- **Cross-tenant resident in gap analysis.** All three queries filter the tenant; a foreign id
  returns an empty result, not another tenant's data.

## Coverage notes

The two web proxies are in scope as the boundary into the functions; they already check session,
epoch, tenant slug and input, and the edge repeats the authorization for direct calls. The cron
paths are the pg_cron RPCs: benchmark refresh, retention, backup log and AI-cache cleanup; the first
three are scheduler-only, the fourth is invoker-safe. No HTTP cron endpoint exists, so there is no
scheduler secret to spoof.

## Residual risk (three weakest points)

1. `profiles.status` is still not enforced by RLS for direct PostgREST reads; a suspended account
   with a live token can read its tenant's rows outside the edge functions. The edge fix closes the
   function path only; the data-layer status gate is an owner decision.
2. The `ai-gap-analysis` catch can still echo an unexpected error message until F2 is validated.
3. `generate-pdf`'s rate limiter fails open if `check_rate_limit` errors; the web proxy limit still
   applies to the normal path, but a direct call would be unmetered during a DB incident.

## Next input

Loop 14 per the SKILLS25 table. For this surface: decide the RLS-level account-status gate; make the
gap-analysis error constant; consider a fail-closed PDF limiter.
