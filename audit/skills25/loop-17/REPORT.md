# SKILLS25 loop 17 — reporting, audit trail and PHI reveal

## Run

- Profile: scoped `standard` pass over the reporting, audit-trail and PHI-reveal surfaces of
  `apps/web` and the migrations that define them. Source ref `119ee9c` (PR #64 head), branch
  `skills25-loop17-reporting-audit-phi`.
- Execution boundary: source review plus the repository's own vitest suites. No deployed endpoint,
  provider console or production identity was contacted; the one owner-observed check is named in
  the PHI finding's remediation.
- Prior runs: loops 1, 3, 5, 9, 11, 13, 15 are prior surfaces. This loop did not re-audit auth,
  storage, mobile, edge functions or webhooks; where a path crosses them the unit is `out_of_scope`.
  No prior loop-17 ledger existed, so no confirmed record was carried.
- Excluded: the gap-analysis and WebADS edge-function role gates (loop 13), mobile PHI (loop 11),
  the full tenant-isolation sweep (loop 3), dependency/release review (loop 19).

**Coverage: 26 units — 19 covered, 4 candidate (findings), 3 out of scope. 0 blocked, 0 deferred.**
Both validators pass:

```
PASS: 26 coverage units valid
PASS: 6 findings valid
```

## Posture

The report and audit read paths are correctly tenant- and role-gated: every route re-derives the
tenant from the session, compares the slug, and filters by `tenant_id`; aggregate RPCs are
definer-safe with a `get_tenant_id()` check; the audit trail is append-only at the privilege, RLS
and trigger layers. The weak seam is PHI: the product's masked-by-default / audited-reveal rule is
enforced in the UI and in the reveal endpoint, but not at the data boundary, and two UI paths
shipped raw identifiers before this loop.

## Confirmed findings

| Severity | Finding | Boundary | Observed result |
|---|---|---|---|
| high | Raw MRN/DOB readable directly from `case_entries` (F4) | PHI data boundary | Supervisor+/admin can select the raw columns through PostgREST with no `phi_view` row |
| medium | Audit export leaves no audit record (F1) | Audit accountability | The export wrote its row through a client the RLS policy blocks, and ignored the error |
| medium | Case-list CSV/payload exported the raw MRN (F2) | PHI export | Raw MRNs in the page payload and downloaded file while the screen masked them |
| medium | Approvals preview rendered raw MRN/DOB (F3) | PHI display | Non-clinical admins saw identifiers with no reveal audit row |

### F4 — raw PHI columns readable through PostgREST (high, confidence high)

- **Where:** `supabase/migrations/00001_schema.sql:53` (table), `20261028000000_restore_public_table_grants.sql:23`
  (`GRANT ALL ON ALL TABLES ... TO authenticated`), `00012_rls_security_fixes.sql:322` (supervisor+
  reads all tenant entries).
- **Who:** a supervisor, director, institution_admin or admin of the tenant.
- **Reproduction:** with the session the app already gives the browser,
  `GET /rest/v1/case_entries?select=patient_mrn,patient_dob&limit=1000`. Source establishes the
  result: the grant is table-wide and RLS cannot restrict columns, so the rows come back with no
  `phi_view` row. No live probe was made.
- **Impact:** every patient identifier in the tenant is readable in bulk by roles that include
  non-clinical administrators, defeating the audited-reveal control for exactly the data it was built
  for.
- **Fix:** revoke table-level SELECT on `case_entries` from `authenticated` and grant SELECT on the
  non-PHI columns (or expose a definer view/RPC). Every `select *` reader (case edit, detail,
  preview, mobile pull) must switch to explicit columns.
- **Owner decision (recorded, not applied):** this is a schema-wide authorization change that also
  affects the mobile client and needs the loop 3 owner plus the full db-test matrix. It is not safe
  to land inside a reporting loop. Apply it as a dedicated schema change before any identifiable
  data is enabled in production.

### F1 — audit export leaves no audit record (medium, confidence high)

- **Where:** `apps/web/app/api/[tenant]/audit/export/route.ts:40` (export), the insert at line 138,
  and the INSERT policy `20260824110000_audit_logs_trigger_depth_insert.sql:24`
  (`pg_trigger_depth() >= 1`).
- **Who:** a director or institution admin of the tenant.
- **Reproduction:** request the export; on the base head it returned 200 CSV and no `audit_export`
  row existed because the client insert ran at trigger depth 0 and the error was not read. The
  second handler `apps/web/app/(authenticated)/[tenant]/audit/export/route.ts` used the service role
  but only logged a failure, so it was fail-open too.
- **Impact:** the accountability record for a bulk export of actor ids and IP addresses is lost — the
  suspicious-activity view can never show the UI export.
- **Fix applied:** both handlers write through the service-role client after the existing tenant and
  role checks and fail closed (500, no file) when the row cannot be written. Route test red → green
  (15/15 in the file).

### F2 — case-list CSV and client payload carried the raw MRN (medium, confidence high)

- **Where:** `apps/web/app/(authenticated)/[tenant]/cases/page.tsx:65` (select) and `:112` (client
  props), `apps/web/lib/cases-csv.ts:30` (cell).
- **Who:** any role that can read the case list; supervisor+ sees every tenant case.
- **Reproduction:** open the list and export; on the base head the MRN column held `MRN-48213`
  while the screen showed `***-**-8213`, and the same raw value was in the page payload. No
  `phi_view` row.
- **Impact:** raw PHI in a file and in the browser with no accounting, for every case on the page.
- **Fix applied:** rows are masked before they are handed to the client component
  (`maskCaseRowsForExport`) and again in the CSV builder; the raw value stays on the server. Tests
  red → green (7/7 in the file).

### F3 — approvals preview rendered raw MRN/DOB (medium, confidence high)

- **Where:** `apps/web/app/(authenticated)/[tenant]/approvals/page.tsx:18` (role gate includes
  institution_admin/admin), `CasePreviewModal.tsx:58` (select) and the render block.
- **Who:** supervisor, director, institution_admin or admin; the non-clinical admin is the
  interesting principal.
- **Reproduction:** open a pending case in the preview; on the base head the panel showed the raw
  MRN and DOB from the client query with no `phi_view` row.
- **Impact:** PHI to non-clinical roles with no accounting record; one case per preview.
- **Fix applied:** the identifiers are no longer selected; the panel shows “Identifiers are hidden.”
  and a Reveal identifiers action calls the existing audited endpoint. Component test red → green.

## Needs validation

None. Every retained record is independently source-verified; no deployment or runtime fact was
decisive for a retained verdict.

## Rejected

- `reports/resident-eval-averages` — residents can call `get_report_counts` and read tenant-wide
  evaluation averages the page hides. The value is an aggregate with no individual record, already
  tenant-scoped; this is a product-presentation question, not a boundary violation.
- `audit/metadata/field-values-phi` — the case audit trigger copies `field_values` (free text) into
  `audit_logs` after stripping MRN/DOB. Readers of `audit_logs` can already read the same case rows,
  so no lower-trust principal gains access. Retained as a hardening note below.

## Hardening and positive patterns

- `audit_logs` is genuinely append-only: UPDATE/DELETE revoked from every app role, BEFORE triggers
  raise, and client INSERTs are impossible outside trigger depth. Keep it.
- `get_report_counts` pins `search_path`, checks `p_tenant_id` against `get_tenant_id()` and is
  revoked from anon — the pattern the other SECURITY DEFINER helpers should copy.
- CSV cells go through `escapeCsvCell`, so formula injection is neutralised on every export route.
- Hardening (not a finding): `field_values` free text is copied into the append-only audit table; if
  identifiable data is ever enabled, decide whether that table may hold free text, and consider the
  retention rule for audit copies after a case is deleted.
- Hardening (not a finding): the case edit page selects `*` and ships the owner's raw identifiers in
  the RSC payload; the owner is the only admitted principal (self-access), but the reveal rule would
  be cleaner if the form loaded the value through the audited endpoint.

## Residual risk / three weakest points

1. **F4 remains open by owner decision.** Until the column privilege or definer view lands, every
   UI mask and the reveal audit are advisory for supervisor+/admin roles.
2. The Excel-facing exports are correct for the current page only (loop 16 finding), so a "full"
   export still requires several pages; this is a completeness risk, not a disclosure one.
3. The audit trail's usefulness depends on the triggers staying attached; a future `select *` reader
   added to a PHI table can silently widen the same boundary again.
