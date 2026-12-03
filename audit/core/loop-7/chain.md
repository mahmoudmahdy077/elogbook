# CORE loop 7 — scripted end-to-end chain

Command (from the repo root):

```
cd apps/web && pnpm exec vitest run --config vitest.acceptance.config.ts --reporter=verbose --disableConsoleIntercept
```

Harness: `apps/web/acceptance/core-end-to-end.acceptance.tsx`. It drives the shipped route
handlers — `POST /api/platform/tenants`, `POST /api/[tenant]/admin/invite`, the shared
`submitDraftEntry` core, `POST /api/[tenant]/approvals/action` — against a stateful in-memory
double. The double transcribes the database rules that matter to the chain: tenant insert +
audit, invite rows (tenant/role), `submit_case`, the supervisor/director queue,
`ensure_pending_approvals`, `approve_case`/`reject_case` with the actor/tenant/state checks, the
case-status audit row, notifications/webhook and `get_report_counts`.

Honest scope note: this host has no Docker/Supabase stack, so the chain is the repo's local
acceptance harness rather than a live PostgREST/GoTrue run. The real stack is exercised by the CI
`db-tests` (all 55 pgTAP files) and `http-matrix` (which seeds real tenants/users and attacks the
page/API routes), both green on the head.

## Steps and result

| Step | Route / core | Observed |
| --- | --- | --- |
| 1 | Platform admin `POST /api/platform/tenants` | 200, institution `chain-hospital` inserted + audited |
| 2 | Institution admin `POST /admin/invite` × 2 | supervisor + resident invite rows in the tenant |
| 3 | Resident creates a draft (form insert) and `submitDraftEntry` | `draft -> pending` |
| 4 | Supervisor pending queue (tenant, `status='pending'`) | case present |
| 5 | Supervisor `POST /approvals/action` approve with comment | 200, `pending -> approved`, approval row + comment |
| 6 | Resident reads the case | `approved` |
| 7 | Admin reports + audit | `approved = 1`, audit row for the case, `case.approved` webhook, resident notification |
| 8 | Cross-tenant supervisor `POST /approvals/action` | 403, case stays approved |

Raw output: `chain-output.txt`.
