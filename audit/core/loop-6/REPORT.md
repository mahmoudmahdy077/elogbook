# CORE loop 6 — security audit of the core workflow

Base: `0fdc27f` (PR #80, CORE loop 5). Method: `/data/.claude/skills/security-audit/SKILL.md`,
scoped to the routes, pages and RPCs shipped in loops 2–5. Not a whole-application audit.

## Result

- 18 coverage units: 17 covered, 1 candidate. Every in-scope surface is in
  `coverage-ledger.json`; both validators pass.
- 1 confirmed finding (medium): the request-verification route skipped the session guard and the
  tenant-active check, so a deactivated/stale-epoch resident, or an approved case in a suspended
  tenant, could still create verification rows and notify supervisors.
- The finding is fixed in this PR with a failing route test first (red at `0fdc27f`: 200 where
  401/403 is required). No owner decision was needed; no other finding was confirmed.
- Carried, not reopened: SKILLS25 F4 (raw `patient_mrn`/`patient_dob` readable by supervisor+ through
  PostgREST). The reveal route itself checks session, tenant and ownership and writes `phi_view`
  first; the direct-column decision remains with the owner.

## What was checked

- **Role/tenant/state enforcement**: resident entry (web/mobile), rejected correction, submit core
  and RPC, approve/reject and the queue, request-verification, invites, role change, deactivation,
  templates, rotations, reports, platform tenant create/status, suspension guard.
- **PHI access audit**: only the reveal route returns raw identifiers and it writes `phi_view`;
  the F4 direct-column path is the recorded decision, not a new finding.
- **IDOR**: ownership/tenant predicates on every case read/write, template update/delete, admin user
  update/action, and the verification owner check.
- **CSRF**: every mutating route in scope validates the Origin; mobile bearer routes are exempt by
  design and authenticate the token.
- **Replay/concurrency**: `approve_case`/`reject_case` `FOR UPDATE` + status check; second decision
  returns `already_reviewed` (route maps to 409); resubmission resets the queue.
- **Enumeration**: admin-only errors; login/reset handled in E2 loop 6 and out of scope here.

## Finding and fix

`apps/web/app/(authenticated)/[tenant]/cases/[id]/request-verification/route.ts` now calls
`enforceSessionEpoch(supabase, user)` after `getUser` and reads `tenants.status` after loading the
case, returning 403 for a non-active tenant. Tests:
`request-verification/__tests__/session-guard.test.ts` — 2 passed (401 for a rejected session
guard, 403 for a suspended tenant, no inserts in either).

## Verification

- `node /data/.claude/skills/security-audit/validate-coverage-ledger.cjs audit/core/loop-6/coverage-ledger.json`
  → `PASS: 18 coverage units valid` (exit 0).
- `node /data/.claude/skills/security-audit/validate-findings.cjs audit/core/loop-6/findings.json`
  → `PASS: 1 findings valid` (exit 0).
- Red→green: the route test failed 2/2 at base and passes 2/2 after the fix; the full web suite and
  typecheck/lint/build stay green.

## Residual risk

1. The audit is scoped to loops 2–5, not the whole app; billing, SSO/SCIM and the platform page
   editor keep their earlier reviews.
2. F4 (direct PostgREST read of raw PHI columns) remains an owner decision; this loop did not change
   grants or columns.
3. The epoch/status guard is only as good as every route remembering it; the ledger names the
   surfaces checked, and a future new route must be added to the same guard list.
