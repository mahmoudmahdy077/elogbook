# SKILLS25 loop 21 — architecture (infrastructure and Supabase config)

Source ref: `6db4c6c` (PR #68 head), branch `skills25-loop21-supabase-config`. Profile: scoped
`standard` pass over the database grant layer, storage, definer functions and project limits.

## Product and principals

E-Logbook is a multi-tenant medical logbook on Supabase (Postgres 17 + PostgREST + Storage + edge
functions). Principals: `anon` (the publishable key with no session), `authenticated` (resident,
supervisor, director, institution_admin, platform admin), and `service_role` (server only). Protected
resources: patient identifiers, case/attachment content, audit rows, billing and AI credentials,
tenant settings.

## Stack and deployment visibility

Migrations in `supabase/migrations` (224 files, replayed in order), `supabase/config.toml`, storage
buckets created by migration, RLS policies, SECURITY DEFINER functions and RPCs, and the deployed
grant matrix restored by `20261028000000`. The hosted project's live ACLs are not in source; the
migration set is the deterministic path. Local Postgres/Storage could not be started (no Docker), so
the verification is source review plus a new replay gate; the pgTAP test is wired into CI's
`db-tests`, which runs against a local stack.

## Entry surfaces

- **PostgREST tables** — every public table is reachable by the roles that hold table privileges,
  filtered by RLS. `case_entries` carries the PHI columns.
- **PostgREST RPCs** — 66 SECURITY DEFINER functions; the client-facing ones check `get_tenant_id()`
  or ownership and are granted to authenticated, with PUBLIC/anon revoked.
- **Storage** — one private `case-attachments` bucket with 20 MB and MIME limits; object policies are
  authenticated + tenant-folder + owner-relation scoped.
- **Config** — `supabase/config.toml` (auth JWT 1h, refresh rotation, 12-char minimum, TOTP; Postgres
  17; Deno 2).

## Trust boundaries

1. **Grant layer.** PostgreSQL privileges decide which verbs/columns a role may use; RLS only filters
   rows. The base grant matrix gave `anon` ALL and default ACLs, so RLS was the only gate (F1); the
   plan-feature policy without `TO` was readable (F2). Fixed by revoking anon and the defaults.
2. **Definer execution.** A SECURITY DEFINER function runs as its owner; it must validate the caller
   and pin `search_path`. All 66 pin it; the two helpers that still had PUBLIC EXECUTE are revoked
   (F3).
3. **Column privacy.** RLS cannot hide a column. `case_entries.patient_mrn/patient_dob` remain
   table-readable by supervisor+/admin, bypassing the audited reveal (F4, carried). The exact
   column-privilege migration and its readers are the recorded plan.
4. **Storage.** Private bucket, size/MIME caps, tenant-folder policies, owner-relation narrowing for
   supervisors.
5. **Secrets.** `ai_config`, `payment_gateway_config`, `rate_limits` and the webhook secret view are
   revoked from client roles; the new anon revoke removes any remaining table path.

## Prior coverage

Loops 1 (auth), 3 (tenant isolation), 5 (storage), 13 (edge), 15 (webhooks), 17 (reporting/audit/PHI)
are prior surfaces. Loop 17's F4 is carried and revalidated here. No prior loop-21 ledger exists.

## Companion selection

- `DATA-ISOLATION-AND-LIFECYCLE.md` — tenant/object isolation, derived data and export.
- `CLOUD-AND-DEPLOYMENT.md` — secret lifecycle and configuration.
- `WEB-PROTOCOL-AND-AUTH.md` — role/session boundaries at the API.
- Excluded: desktop/mobile IPC (loop 11), AI/LLM (no model surface), memory safety (no native code),
  supply chain (loop 19).
