# SKILLS25 loop 25 — architecture (final re-audit)

Source ref: `be437d3` (PR #72 head), branch `skills25-loop25-final-reaudit`. This is a closing pass
over the whole 25-loop program, not a new surface.

## Program shape

- **12 security loops** (1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23) covering auth/session, tenant
  isolation, storage, billing, admin/platform, mobile, edge functions, webhooks, reporting/PHI, CI/supply
  chain, infrastructure/grants and data lifecycle.
- **12 design loops** (2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24) covering the auth pages,
  dashboard, case list/detail, case create, admin users/roles, mobile screens, billing/reports,
  reports/exports, platform admin, onboarding/empty/error/offline, the token system and the
  cross-app consistency pass.
- **Loop 25** verifies the fixes at the head and closes the coverage.

## Principal and boundary map (security loops)

| Loop | Boundary | Strongest control at the head |
|---|---|---|
| 1 | Auth/session | AAL2-only recovery issuance; epoch-checked sessions |
| 3 | Tenant isolation | owner/tenant RLS policies; duty RPC membership check |
| 5 | Storage/export | per-resource export audit; identity from profile |
| 7 | Billing | plan tenant-type check; failed-event retry without duplicate |
| 9 | Admin/platform | route guards (audit-only, no findings) |
| 11 | Mobile | legacy draft cleanup; push token handover RPC |
| 13 | Edge functions | shared auth: active profile + token epoch |
| 15 | Webhooks | tenant-secret HMAC; anon revoked from the secret view |
| 17 | Reporting/PHI | masked exports, audited reveal/export; **F4 open** |
| 19 | CI/supply chain | SHA-pinned actions/images, frozen installs, Gate K |
| 21 | Infra/grants | anon privileges and defaults revoked; Gate L |
| 23 | Data lifecycle | audited PDF export; **backup F1 and retention F2 open** |

## Verification model

Each confirmed record from loops 1–23 was re-checked at `be437d3`: the migration/code path was read
and, where the fix has a runnable test, that test was executed. The named web tests (audit export,
cases CSV, approvals preview, PDF export, webhooks) ran 5 files / 36 tests; the CI hardening and
Supabase grant gates ran green; the remaining DB/mobile/Deno fixes are covered by the head's
`db-tests`, `deno-test` and `Build Mobile` jobs, which are green on the recorded head.

## Coverage closure

15 loop-25 units: 12 per security loop (`covered`, each fix verified) and 3 `blocked` on the owner
decisions that were explicitly deferred (F4 PHI columns, F1 backup durability, F2 retention erasure).
No unit remains `candidate`: loop 13's and loop 15's candidate units are closed by the verified fixes.
No `deferred` or `out_of_scope` unit remains open in the closing ledger; the per-loop ledgers keep
their own out-of-scope notes.

## Design program

Twelve design loops delivered and the loop 22 token system unified spacing/radius/type/motion; loop
24 converged four cross-page outliers (page titles, the status chip, the audit register, the inline
error card). No design work runs in this loop.

## Not in scope

No production data, grants, roles, factors, secrets or buckets are touched. No new feature is added;
only a regression discovered by this re-audit would be fixed. F4 and the owner decisions are carried
verbatim, not re-litigated.
