# SKILLS25 loop 25 — final re-audit

## Run

- Closing pass over the 25-loop program at `be437d3` (PR #72 head), branch
  `skills25-loop25-final-reaudit`.
- Execution boundary: source verification of every confirmed record plus the runnable tests, the
  two program gates and the head's CI. No production system was touched.
- **Coverage: 15 loop-25 units — 12 covered (one per security loop), 3 blocked on owner decisions.
  0 candidate, 0 deferred, 0 out of scope.** Both validators pass:

```
PASS: 15 coverage units valid
PASS: 3 findings valid
```

## Fix verification at the head

| Loop | Confirmed | Fix present | Check run now | Result |
|---|---|---|---|---|
| 1 | 1 | `20261202000400_e2_recovery_aal2.sql` requires the aal2 claim | migration read; `e2_04` in db-tests (head green) | PASS |
| 3 | 3 | `20261202000500_s3_write_scope.sql` owner/tenant policies + duty membership | migration read; `s3_01` in db-tests | PASS |
| 5 | 2 | `_shared/export-audit.ts` per-resource rows; identity from profile | source read; `deno-test` green on head | PASS |
| 7 | 2 | `create-checkout` tenant-type check; `_shared/billing.ts` retry | source read; `deno-test` green | PASS |
| 9 | 0 | audit-only, no findings | — | PASS (n/a) |
| 11 | 2 | `legacy-migration.ts` cleanup; `register_push_token` handover | source read; mobile test/build jobs green | PASS |
| 13 | 1 | `_shared/auth.ts` active profile + token epoch | source read; `deno-test` green; candidate closed | PASS |
| 15 | 2 | dispatcher signs with `get_tenant_webhook_secret`; anon grant revoked | `webhooks.test.ts` 11/11 (within 36-test batch) | PASS |
| 17 | 4 | cases CSV mask, audit-export row, preview reveal; F4 open | `cases-csv` 7/7, audit export 15/15, modal 1/1 | PASS (3 fixed, 1 carried) |
| 19 | 7 | pins, frozen installs, env indirection, digests, Deno pin | `verify-ci-hardening` → OK (12 workflows, 68 run blocks) | PASS |
| 21 | 4 | anon grants/defaults revoked; policy/helpers scoped; F4 open | `verify-supabase-grants` → OK (224 migrations, no anon reads) | PASS (3 fixed, 1 carried) |
| 23 | 3 | PDF export audited; backup and retention open | `export-pdf` 2/2; backup has no upload; retention has no case delete | PASS (1 fixed, 2 carried) |

The web test batch: **5 files / 36 tests passed** (audit export, cases CSV, approvals preview, PDF
export, webhooks). The two program gates are green. The DB, Deno and mobile fixes are exercised by
the head's `db-tests`, `deno-test` and `Build Mobile` jobs, green on the recorded head.

## Findings

**30 unique confirmed findings** across loops 1–23: **4 high, 15 medium, 11 low**. **27 are fixed**
and verified present at the head. **3 remain open by owner decision**, exactly as recorded:

| Fingerprint | Severity | Owner decision |
|---|---|---|
| `phi/case-entries/raw-columns` | high | Column-privilege migration + mobile owner + full db-test pass (loops 17/21) |
| `backup/local-only` | high | Durable encrypted destination + credentials + restore drill (loop 23) |
| `retention/soft-delete-only` | medium | Audit-redaction policy + storage credentials for object deletion (loop 23) |

No deferred finding was silently changed. Loop 13's and loop 15's candidate units are closed by the
verified fixes; no candidate remains in the closing ledger.

## Design program

Twelve design loops changed the auth pages, resident dashboard, case list/detail, case create, admin
users/roles, mobile screens, admin billing/reports, reports/exports, platform admin,
onboarding/empty/404/500/offline, the token system and the cross-app consistency pass. The loop 22
`--ds-*` tokens are the single scale; loop 24 closed the page-title, status-chip, audit-register and
inline-error outliers. No design surface changed in this loop.

## Program posture

The explicit controls now hold where the program tested them: tenant/owner RLS on the audited write
paths, MFA/AAL2 for recovery and privileged roles, service-role-only accountability writes that fail
closed, signed webhook deliveries, masked PHI exports with audited reveals, SHA-pinned CI and
digest-pinned images, and anon privileges removed. The three open items are not code defects: they
are a schema-wide PHI access decision, a backup destination, and a retention/erasure policy — each
needs Mahmoud.

## Residual risk / three weakest points

1. **F4** — raw PHI columns remain readable by supervisor+/admin through PostgREST; the mask and
   reveal audit stay advisory until the column-privilege migration lands with the mobile owner.
2. **F1** — no durable backup exists; the nightly run writes to the ephemeral runner, storage objects
   are excluded, and no restore has been drilled.
3. **F2** — retention only soft-deletes; PHI persists in the table, storage and append-only audit
   past the window.

## Next input

Program complete after this loop. Mahmoud's three decisions above, then E2 resumes at loop 6.
