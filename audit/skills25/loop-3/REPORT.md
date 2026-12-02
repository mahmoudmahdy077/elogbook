# Security audit report — elogbook tenant isolation (SKILLS25 loop 3)

- Target: mahmoudmahdy077/elogbook at `b4f31ba`, branch `skills25-loop3-tenant-isolation`.
- Profile: `standard`, scoped to tenant isolation (RLS, PostgREST, RPCs, storage, web/mobile read paths).
- Coverage: 22 ledger units, all `covered`; 5 findings — 3 confirmed (2 high, 1 medium), 2 rejected, 0 needs-validation.
- All three confirmed findings are fixed in this PR with failing tests first; the two rejected candidates are recorded with the reason they do not hold.

## Confirmed

### 1. A director can insert records into another tenant's rotations and scholarly activities (high)

The INSERT policy on `public.rotations` and the INSERT/UPDATE/DELETE policies on
`public.scholarly_activities` check only `get_user_role()`. The 2026-11-26 owner-scope migration
dropped each table's blanket tenant policy, and permissive policies are OR'd, so a director of
tenant A can insert a row with tenant B's id and a tenant B resident. The UPDATE/DELETE policies
carry the same missing predicate; in practice they affect no rows because PostgreSQL also needs a
SELECT policy to expose the row, and both tables' SELECT policies are tenant-scoped. The insert is
reachable and was confirmed by the pgTAP matrix (red: `caught: no exception`, wanted 42501).
Fix: `tenant_id = get_tenant_id()` in USING and WITH CHECK on all five policies.

### 2. A director can read and edit shared reflections in every tenant (high)

`public.reflections` grants the author, or any director/institution_admin/admin when `shared` is
true, with no tenant predicate — and the blanket tenant policy was dropped. A director of tenant A
can list, read, edit and delete tenant B's shared reflections. Confirmed by the pgTAP matrix
(select: have 1 want 0; update and delete: 1 row each). Fix: the tenant predicate on insert,
select, update (with a WITH CHECK) and delete.

### 3. `get_duty_4wk_violations` reads any tenant's duty-hour violations (medium)

The RPC is SECURITY DEFINER and executable by any authenticated user; its WHERE uses the supplied
`p_tenant_id` verbatim. Every sibling tenant-id RPC refuses a foreign id with 42501; this one did
not. Confirmed (red: `caught: no exception`). Fix: the same 42501 guard, with service_role keeping
the ability to target a tenant or read all rows.

Also fixed in the same PR, carried from loop 2 and re-verified: `/reset-password` was absent from
the middleware public-path list, so a recovery session was redirected to `/{tenant}/dashboard`
before it could set a password (HTTP matrix `AUTH1`). This is a functional/availability defect,
not a trust-boundary violation, so it is not counted as a security finding.

## Rejected

- **`secret_tenant_webhooks` is granted to anon.** The view is not `security_invoker`, but its own
  WHERE (`get_user_role() = 'admin' OR (tenant_id = get_tenant_id() AND role = 'institution_admin')`)
  returns no rows for anon because `auth.uid()` is NULL. The grant is unnecessary, not exploitable.
- **Payments readable by any tenant member.** The live project still shows the old policy, but the
  reviewed revision already replaces it with an institution_admin/admin check (`20261201000200`).
  That is the deployed-versus-source gap already carried in STATE.md, not a defect at this ref.

## Coverage statement

One prior compatible ledger exists (`audit/skills25/loop-1/`, auth and session, 23 units); it holds
no tenant-isolation units, so this run seeds fresh units with `prior_status: none`. E1's verified
tenant findings were re-derived from current source and are carried as covered units (case status,
approvals, payments, subscriptions, profiles/roles, audit logs, storage, secret RPCs, mobile
bearer). No finding from E1 was re-opened: each fix is present at `b4f31ba`. This is a scoped run
and does not claim the rest of the application is clean.

## Residual and gaps

1. The hosted project is still on `main`; the branch's fixes (and the E1 stack) are not deployed.
   Read-only pg_policies on the live project therefore show the older policies.
2. No browser-level test of the recovery page: the middleware decision has a unit test and the
   HTTP matrix asserts the rendered form, but e2e remains condition-skipped in CI.
3. The anon grant on `secret_tenant_webhooks` is left in place (inert, out of the confirmed set).
4. `authenticated` holds EXECUTE on the pgTAP helper functions installed in `public`; they are
   SECURITY INVOKER, so they grant no privilege beyond what the caller already has. Recorded, not
   treated as a finding.
