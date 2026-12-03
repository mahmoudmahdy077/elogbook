# SKILLS25 loop 23 — architecture (data lifecycle: retention, deletion, backups, export)

Source ref: `a4b5e3b` (PR #70 head), branch `skills25-loop23-data-lifecycle`. Profile: scoped
`standard` pass over the retention job, soft/hard deletion, tenant lifecycle, the backup path and
every export.

## Product and principals

E-Logbook stores patient-linked case entries, attachments, evaluations, consent and audit rows across
tenants. Principals: residents (own cases), supervisor+, director/institution_admin/admin (tenant),
service_role (cron/backup/export helpers), and operators (maintenance SQL). Lifecycle-sensitive
resources: `case_entries` (PHI columns and `field_values`), `case_attachments` + the storage bucket,
`audit_logs` (append-only, copies case content), `consent_records`, `ai_query_logs`, and the backup
artifacts.

## Stack and deployment visibility

Supabase Postgres 17 with RLS, `pg_cron` for the daily retention call, a Storage bucket for
attachments, a nightly GitHub Actions backup running `pg_dump` through the Supabase pooler, and the
export routes/pages in the Next.js app. Hosted backup/PITR and bucket lifecycle are provider settings
not in source.

## Lifecycle paths

1. **Retention** — `enforce_data_retention()` (daily cron) loops tenants, computes the cutoff from
   `data_retention_days` (default 2555), soft-deletes old cases, deletes AI logs/consent/attachments
   rows and cache, and inserts one `data_retention_purge` audit row. It never hard-deletes cases and
   never deletes storage objects.
2. **Deletion** — case delete is a soft delete via RLS-pinned UPDATE policies; every read filters
   `deleted_at IS NULL`. No client hard-delete exists. Tenant lifecycle is status/soft, not delete.
3. **Audit** — `audit_logs` is append-only (privilege + RLS + trigger), strips `patient_mrn`/`dob`,
   and copies the remaining row, including free-text `field_values`.
4. **Backup** — `backup.yml` installs the pg 17 client, resolves the pooler host, runs
   `scripts/backup-db.sh`, which `pg_dump`s to a local directory and prunes old local files. No
   upload, no encryption, no storage-object capture, no restore step.
5. **Export** — cases CSV (client, masked MRN), reports CSV (aggregates/staff), audit export
   (audited, fail-closed), PDF export (now audited, fail-closed), compliance export (counts/audit
   metadata/consent), WebADS (director+, edge).

## Trust boundaries

- **Retention vs PHI.** Retention is a visibility control here, not an erasure control: rows and
  storage files persist (F2).
- **Audit immutability vs erasure.** The trail cannot be rewritten by app roles; the retention plan
  must decide how free-text audit copies are handled.
- **Backup durability.** A control that only writes to an ephemeral runner is not a backup (F1).
- **Export accountability.** PHI exports must leave an audit row; the PDF path did not (F3, fixed).
- **Hosted configuration.** PITR/daily backups and storage lifecycle depend on the Supabase project
  settings (N1).

## Prior coverage

Loop 3 (tenant isolation), 5 (storage), 17 (audit/PHI, carry F4 as a recorded owner decision), 19
(CI/backup workflow), 21 (grants/storage policy). F4 is out of scope here and unchanged. No prior
loop-23 ledger.

## Companion selection

`DATA-ISOLATION-AND-LIFECYCLE.md` (deletion/retention/export), `CLOUD-AND-DEPLOYMENT.md` (backup
configuration and secret lifecycle), `SUPPLY-CHAIN-AND-RELEASE.md` excluded (loop 19). No UI change.
