# SKILLS25 loop 17 — architecture (reporting, audit trail, PHI reveal)

Source ref: `119ee9c` (PR #64, loop 16 head), worktree clean at branch
`skills25-loop17-reporting-audit-phi`. Profile: scoped `standard` pass over the reporting,
audit-trail and PHI-reveal surfaces named in the loop assignment.

## Product and principals

E-Logbook is a multi-tenant medical resident logbook. Principals: `resident`, `supervisor`,
`director`, `institution_admin`, `admin` (platform), and an unauthenticated visitor. Protected
resources in scope: case entries with patient identifiers (`patient_mrn`, `patient_dob`,
`field_values`), faculty evaluations, duty periods, and the tenant audit trail (`audit_logs`).
Normal authority: a resident reads and edits their own cases; supervisor+ read tenant cases and
approve; director/institution_admin/admin read the audit trail; director+ export tenant reports.

## Stack and deployment visibility

Next.js 16 app router (`apps/web`), Supabase Postgres with RLS and SECURITY DEFINER RPCs, Supabase
Auth, edge functions for PDF/WebADS/gap analysis, Vercel hosting. Local execution available:
`pnpm install`, vitest, `pnpm build:web`; the DB tests need `supabase start` (Docker). No deployed
endpoint was probed; the audit is source plus unit/route tests, as the loop requires.

## Entry surfaces and paths

- Pages: `reports/page.tsx` (RPC `get_report_counts`, resident options), `reports/duty-hours/page.tsx`
  (duty_periods), `audit/page.tsx` (audit_logs with filters/pagination/suspicious view),
  `cases/page.tsx` (case list and client CSV), `cases/[id]/page.tsx` (masked detail),
  `cases/[id]/edit/page.tsx` (owner edit payload), `approvals/page.tsx` → `CasePreviewModal`.
- Route handlers: `api/[tenant]/reports/{specialty,status,evaluations,duty-hours}.csv`,
  `api/[tenant]/export-pdf`, `api/[tenant]/reports/webads`, `api/[tenant]/reports/gap-analysis`,
  `api/[tenant]/audit/export`, `api/[tenant]/cases/[id]/phi-reveal`.
- RPC/trigger sinks: `get_report_counts`, `audit_case_entry`, `audit_table_change`, the append-only
  `audit_logs` policies and triggers, `hash_patient_mrn`.

## Trust boundaries and strongest controls

1. **Tenant boundary** — every page and route derives the tenant from the session profile and
   compares the slug; queries carry `tenant_id`; RLS is the last line. `get_report_counts` checks
   `p_tenant_id` against `get_tenant_id()` and is revoked from anon.
2. **Role boundary** — report CSVs allow supervisor+; WebADS and audit export allow director+; the
   audit page redirects others; the approvals page admits supervisor+. The client preview was the
   weak point: it carried the role gate but fetched raw identifiers.
3. **PHI boundary** — identifiers are masked by default (`lib/phi-mask.ts`); the only raw source is
   `POST /api/[tenant]/cases/[id]/phi-reveal`, which writes a `phi_view` audit row through the
   service-role client before returning values. `audit_case_entry` strips `patient_mrn`/`patient_dob`
   from audit metadata.
4. **Audit integrity** — `audit_logs` is append-only: UPDATE/DELETE revoked from every app role,
   BEFORE UPDATE/DELETE triggers raise, and the INSERT policy admits only trigger-depth writes. The
   export route's attempt to write its own accountability row through the client could not pass that
   policy (finding F1).
5. **Export boundary** — CSV cells go through `escapeCsvCell` (quotes doubled, formula prefixes
   neutralised); the client exports are role-scoped by the page and tenant-scoped by RLS.

## Prior coverage and gaps

Loops 1 (auth/session), 3 (tenant isolation sweep), 5 (storage), 11 (mobile), 13 (edge auth) and
15 (webhooks) are prior surfaces and are not re-audited; where this loop touches them it records an
`out_of_scope` unit (gap-analysis and WebADS edge role gates, mobile PHI). Loop 16 changed the export
UI but not the CSV content; this loop found the raw-MRN path behind it. No prior loop-17 ledger
exists, so no confirmed record was carried.

## Companion selection

- `WEB-PROTOCOL-AND-AUTH.md` — route authorization, session checks, CSRF, cache headers.
- `DATA-ISOLATION-AND-LIFECYCLE.md` — tenant scope, derived data, export/migration and retention.
- `CLIENT-SIDE.md` — the approvals preview and the edit payload are browser-delivered PHI.
Excluded: cloud/deployment (provider settings), desktop/mobile IPC (loop 11), supply chain (loop 19),
protocol/RPC framing (no custom protocol), resource exhaustion (no untrusted work amplification on
these reads beyond existing rate limits).
