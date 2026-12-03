# SKILLS25 loop 23 — data lifecycle

## Run

- Profile: scoped `standard` pass over retention, deletion, the backup path and every export. Source
  ref `a4b5e3b` (PR #70 head), branch `skills25-loop23-data-lifecycle`.
- Execution boundary: source review plus the repository's route test for the export fix. No
  production database, backup or bucket was touched; no backup was run.
- Prior runs: loops 3, 5, 17, 19, 21. F4 (raw PHI columns) stays a recorded owner decision and is
  out of scope. No prior loop-23 ledger.
- **Coverage: 18 units — 14 covered, 4 candidate (findings), 0 blocked/deferred/out of scope.**
  Both validators pass:

```
PASS: 18 coverage units valid
PASS: 6 findings valid
```

## Posture

Soft-delete and RLS reads are consistent: deleted rows disappear from every list/detail/RPC, and
only the owner or supervisor+ can mark a case deleted. Audit immutability holds. The gaps are at the
lifecycle edges: retention hides rather than erases, the nightly backup is written to a runner that
is then discarded, and one PHI export left no accountability row. The last is fixed here; the first
two need an owner decision because they depend on a durable bucket/credentials and on the
audit-retention policy.

## Confirmed findings

| Severity | Finding | Boundary | Outcome |
|---|---|---|---|
| high | F1 nightly backup only exists on the ephemeral runner | Backup durability | Owner decision: durable encrypted destination + storage objects + restore drill |
| medium | F2 retention only soft-deletes; rows, PHI and storage files persist | Retention/erasure | Owner decision + migration plan recorded |
| low | F3 PDF export left no audit row | Export accountability | Fixed; test red → green |

### F1 — no durable backup (high)

`backup.yml` runs `scripts/backup-db.sh` on `ubuntu-latest`; the script `pg_dump`s to a local
directory and prunes local files. There is no upload step, no encryption, no storage-object capture
and no restore. The runner is discarded, so a completed run leaves nothing recoverable.

**Owner decision:** select a private encrypted destination (Supabase Storage bucket with lifecycle, or
S3-compatible with SSE/versioning), add a fail-closed upload, include Storage objects, and record a
quarterly restore drill. Requires bucket + credentials only the owner can create.

### F2 — retention does not erase (medium)

`enforce_data_retention()` only sets `deleted_at`; `patient_mrn`, `patient_dob` and `field_values`
remain in the table, storage objects are never removed, and the audit copy of `field_values` is
append-only. Attachments are only removed when the case was already soft-deleted before the cutoff.
Plan: purge or irreversibly de-identify rows after the window via a definer RPC with correct FK
order; delete storage objects through the Storage API first; decide the audit redaction/hold policy;
add a db test that a past-window row has no identifiers. **Owner decision** on audit retention and
storage credentials.

### F3 — PDF export now audited (low, fixed)

`GET /api/[tenant]/export-pdf` returned the caller's approved cases without an audit row. It now
writes `export_pdf` through the service-role client after the tenant/ownership checks and returns
500 without the PDF if the write fails. Test red (no audit call, 200 on failure) → green (2/2).

## Needs validation

| Lead | Trace | Unresolved fact | Safe next step |
|---|---|---|---|
| N1 PITR/daily backups | `supabase/config.toml` has no backup keys; `backup.yml` is local-only | Whether the hosted project has PITR/daily backups and a tested restore | Owner checks Database → Backups and runs one restore into staging; record RPO/RTO |

## Rejected

- `retention/audit-delete` — retention never deletes or rewrites `audit_logs`; it inserts one
  `data_retention_purge` row.
- `tenant/erasure-blocked` — no client path hard-deletes a tenant; the only hard delete is operator
  maintenance as the superuser, which bypasses the audit trigger by design.

## Hardening and positive patterns

- Case delete is soft and RLS-pinned; every read filters `deleted_at IS NULL`.
- Audit immutability is layered (privilege, RLS, trigger) and MRN/DOB are stripped before write.
- Audit export is audited and fail-closed (loop 17); the PDF path now matches it.
- Case CSV exports masked identifiers only and no free-text fields.
- Hardening: store backups encrypted and treat the dump as PHI (F1); add a storage lifecycle rule
  independent of the database job.

## Coverage summary

18 units: retention function/cron/admin RPC, soft-delete policies, storage object lifecycle, audit
lifecycle, tenant lifecycle, backup workflow/script/config/log, PITR (N1), PDF/CSV/audit/compliance/
WebADS exports. 14 covered, 4 candidate. No production data was read or changed.
