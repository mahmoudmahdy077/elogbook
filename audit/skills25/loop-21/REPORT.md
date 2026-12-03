# SKILLS25 loop 21 — infrastructure and Supabase config

## Run

- Profile: scoped `standard` pass over the database grant layer, storage buckets/policies, SECURITY
  DEFINER functions and the project config. Source ref `6db4c6c` (PR #68 head), branch
  `skills25-loop21-supabase-config`.
- Execution boundary: source plus a new replay gate (`scripts/verify-supabase-grants.mjs`). Local
  Postgres/Storage could not be started (no Docker); the new pgTAP test runs in CI's `db-tests`.
  No production database, role or grant was touched.
- Prior runs: loops 1, 3, 5, 13, 15, 17. Loop 17's F4 is carried and revalidated. No prior loop-21
  ledger existed.
- **Coverage: 17 units — 13 covered, 4 candidate (findings), 0 blocked/deferred/out of scope.**
  Both validators pass:

```
PASS: 17 coverage units valid
PASS: 6 findings valid
```

## Posture

The client-facing RPC set is disciplined: every definer function pins `search_path`, and every
function granted to authenticated also revokes PUBLIC/anon. Storage is private, capped and
tenant-folder scoped. The weak layer is the **grant matrix**: anon held ALL on every public table and
sequence plus the same default ACLs for future objects, so RLS was the single gate; one PUBLIC policy
(the plan-feature read) was already exposed. That is fixed here, with a replay gate and a database
test. The remaining high item is the PHI column exposure carried from loop 17; its exact migration
plan is recorded below as an owner decision.

## Confirmed findings

| Severity | Finding | Boundary | Outcome |
|---|---|---|---|
| high | F4 raw `patient_mrn`/`patient_dob` readable by supervisor+/admin | PHI column boundary | Carried; exact migration plan + owner decision recorded, not applied |
| medium | F1 anon holds ALL on every table/sequence and future defaults | Grant layer | Fixed: anon privileges and defaults revoked |
| low | F2 `custom_plan_features` policy applied to PUBLIC | Policy role | Fixed: recreated TO authenticated |
| low | F3 two definer helpers PUBLIC-executable | Definer execution | Fixed: revoked from PUBLIC/anon |

### F4 — raw PHI columns (high, carried, owner decision)

`authenticated` holds table-level SELECT on `case_entries` and the supervisor+ RLS policy is
tenant-wide, so `?select=patient_mrn,patient_dob` returns raw identifiers with no `phi_view` row.
The mask and the reveal audit are UI/advisory.

**Migration plan (exact, not applied):**

1. `get_case_identifiers(p_case_id uuid)` SECURITY DEFINER: verify the caller's tenant, and for a
   resident ownership; write the `phi_view` audit row; return mrn/dob. Grant authenticated.
2. `REVOKE SELECT, INSERT, UPDATE ON public.case_entries FROM authenticated;` then
   `GRANT SELECT` on every non-PHI column and `GRANT INSERT (patient_mrn, patient_dob)` /
   `GRANT UPDATE (patient_mrn, patient_dob)` — column grants allow writing without reading.
3. A security-invoker view with a `masked_mrn` column for the case list/detail; the edit form loads
   the raw value through the RPC after the audit row.
4. `phi-reveal` and `sync_pull_changes` switch to the definer read after their own checks.
5. Full `db-tests` + the mobile loop (11) against the new grants and the offline payload.

**Owner decision:** land it with the mobile owner (sync_pull_changes and the mobile offline payload
read the raw columns) and a full db-test pass. Until then the finding remains open; it is not a
silent drop.

### F1 — blanket anon privileges (medium, fixed)

`20261028000000` runs `GRANT ALL ON ALL TABLES/SEQUENCES ... TO anon` and grants the same on future
objects via DEFAULT PRIVILEGES. Anon therefore holds SELECT/INSERT/UPDATE/DELETE/TRUNCATE and DDL-
adjacent privileges on every public table; RLS is the only gate. `20261203000100` revokes anon on
tables, sequences and functions, revokes the anon defaults, and scopes the plan-feature policy.
`scripts/verify-supabase-grants.mjs` replays the set: base 4 failures, head clean with no anon reads.

### F2 — plan-feature policy (low, fixed)

`custom_plan_features` had `FOR SELECT USING (true)` with no `TO`, so PUBLIC (including anon) passed;
with the anon grant the table was anonymously readable. Dropped and recreated `TO authenticated`.

### F3 — anon-callable definer helpers (low, fixed)

`invite_user` (an inert stub) and `tenant_identifiable_allowed` (returns a tenant's data-mode flag
for any supplied id) kept PostgreSQL's default PUBLIC EXECUTE. Both are revoked from PUBLIC/anon and
granted to authenticated/service_role.

## Needs validation

| Lead | Trace | Unresolved fact | Safe next step |
|---|---|---|---|
| Hosted ACL parity | `20261028000000` says it restores the deployed matrix; the live project's `pg_default_acl` and anon grants are not in source | Whether the hosted project matches the migration replay after this migration is applied | Owner runs the two queries in `supabase/tests/p2_36_anon_privileges.sql` against staging; expect six pass |

## Rejected

- `supabase/grants/anon-write-path` — the grant is necessary but not sufficient; every write policy is
  authenticated/role-gated, anon writes are default-denied by RLS, and TRUNCATE is not exposed by
  PostgREST.
- `storage/bucket/public` — the bucket is private, 20 MB, explicit MIME list, and every object policy
  is authenticated + tenant-folder scoped with owner narrowing.

## Hardening and positive patterns

- Every definer function sets `search_path` (empty, `public`, or `public, pg_temp` in that order).
- `get_tenant_id`/`get_user_role` read verified JWT claims only and are safe for anon (return null).
- Secret tables and the webhook secret view are revoked from client roles.
- The new replay gate makes the anon grant and the policy role class machine-checked in Gates.
- Hardening (not changed): `case_entries.patient_hash` stays readable; it is a hash, but confirm the
  hashing salt is per-tenant and not reversible before the column-privilege migration.

## Coverage summary

17 units: grant matrix, defaults, plan-feature policy, definer helpers, PHI columns, storage bucket,
storage policies (two migrations), insert/storage hardening, definer inventory, JWT helpers,
reference-table policies, RLS coverage, secret revokes, auth config, runtime versions, migration
ordering/gate and the new SQL test. 13 covered, 4 candidate. No live database was queried.
