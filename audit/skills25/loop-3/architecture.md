# Architecture — elogbook tenant isolation (SKILLS25 loop 3)

Source ref: `b4f31ba` (PR #49 tip), clean worktree, branch `skills25-loop3-tenant-isolation`.
Scope: tenant isolation across the Postgres schema, PostgREST exposure, SECURITY DEFINER RPCs,
storage policies and the web/mobile read paths. Profile: `standard`, scoped to that boundary.

## Product and principals

elogbook is a multi-tenant logbook for medical residency programs. Tenants are institutions
(`public.tenants`); each `profiles` row binds an `auth.users` id to one tenant and one role:
`resident`, `supervisor`, `director`, `institution_admin`, `admin`, plus a platform operator area.

Lower-trust principals, in order: anonymous visitor (anon key only), resident, supervisor,
director/institution_admin (tenant admins), platform admin, service_role (server only).
Protected resources: case entries and their PHI fields, approvals, comments and evaluations,
payments and subscriptions, audit logs, duty hours and schedules, reflections, attachments,
tenant configuration and secrets (AI, payment gateway, SSO, webhooks), invites and SCIM tokens.

## Comparable baseline

The product sits where MedHub / New Innovations / One45 sit: one institution's program staff must
never read another institution's trainee records, and the institution boundary is the primary
data boundary. That makes a role-only RLS predicate a real defect, not a hardening preference.

## Stack and deployment paths

Next.js (App Router) on Vercel, Expo mobile, Supabase Postgres with RLS. The browser and mobile
clients speak PostgREST and Storage directly with a user JWT, so RLS is the enforcement point for
all data reads and writes; Next route handlers add tenant checks for the API surface. Migrations
under `supabase/migrations` are the schema of record; the hosted project (`nuyedxkzaimlzaetbpaw`)
is reachable read-only for corroboration but is still on `main`, so any live pg_policies reading
describes the deployed revision, not this branch.

Offline build/test: `pnpm typecheck`, `pnpm test`, `pnpm build:web`; database behaviour is tested
by pgTAP files run through `supabase db test` in CI (a full local stack needs Docker, which this
host does not have). No target code was executed outside that CI harness.

## Entry surfaces and controls

- **PostgREST table access** — RLS `USING`/`WITH CHECK` per table; `FORCE ROW LEVEL SECURITY` is on
  for every public table. 64 tables, all with RLS enabled.
- **PostgREST views** — the decrypting `secret_*` views are non-invoker but carry their own
  tenant/role `WHERE`; the duty and storage-usage views are `security_invoker`.
- **RPCs** — SECURITY DEFINER functions are the second boundary. The `p_tenant_id` family checks
  the argument against `get_tenant_id()`; the case-status RPCs use a transaction-local GUC.
- **Storage** — one private bucket (`case-attachments`); object policies pin `foldername[1]` to
  `current_tenant_slug()` and the owner's case folder.
- **Web** — `lib/supabase/middleware.ts` resolves the caller's tenant and rejects a path whose
  first segment is another tenant's slug; `enforceSessionEpoch` and the admin helpers add role and
  epoch checks per route.
- **Mobile** — bearer token validated with GoTrue, user-scoped client, no trusted tenant header.

## Source → sink paths that matter

1. **User JWT → PostgREST → RLS.** The whole tenant boundary for client reads/writes. A policy that
   omits `tenant_id` is directly reachable with the anon key plus a user token.
2. **User JWT → RPC → definer body.** The body runs as the function owner; its guard is the only
   control. `get_duty_4wk_violations` lacked that guard; the other tenant-id RPCs have it.
3. **Browser → middleware → tenant page.** Slug mismatch redirects to the caller's dashboard. This
   guard also treats an unknown first segment as a tenant, which is why a public recovery page had
   to be named in the public list.
4. **Upload → storage policy → object.** Path-based tenancy; p2_31/p2_32 cover the owner and
   tenant cases.

## Prior coverage

One compatible prior ledger exists: `audit/skills25/loop-1/coverage-ledger.json`, a scoped run over
authentication and session (23 units). It contains no tenant-isolation units, so this run seeds
fresh units with `prior_status: none`. E1's verified findings live in `LOOPS.md` and the migration
files rather than in a skill ledger; each was re-derived from current source here and is carried as
a covered unit (case status, approvals, payments, subscriptions, profiles, audit, storage, secrets,
mobile bearer), not re-reported. Prior gaps carried into this run: the `/reset-password` recovery
route (loop 2) and the deployed-versus-source drift of the hosted project.

## Companion selection

`DATA-ISOLATION-AND-LIFECYCLE.md` (Core discipline, Universal moves, Validation rules) is selected
for every unit: the attack is about tenant-scoped rows, derived copies (views, audit, exports) and
lifecycle. `CLOUD-AND-DEPLOYMENT.md` is excluded because the hosted dashboard settings and
provider-side policies are not in the repository; `WEB-PROTOCOL-AND-AUTH.md` is excluded because
token hardening belongs to loop 1. The ledger records both exclusions per unit.
