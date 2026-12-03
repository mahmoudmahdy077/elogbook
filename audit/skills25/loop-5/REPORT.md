# Security audit report — storage, uploads and exports (SKILLS25 loop 5)

- Target: mahmoudmahdy077/elogbook at `c02794e`, branch `skills25-loop5-storage-exports`.
- Profile: `standard`, scoped to storage, uploads and exports.
- Coverage: 20 ledger units, all covered; 5 findings — 2 confirmed (1 medium, 1 low), 3 rejected; 0 needs-validation.
- Both confirmed findings are fixed in this PR with failing tests first (`deno test`, red then green) plus new HTTP export rows.

## Confirmed

### 1. No audit row was written for multi-case PDF or multi-resident WebADS exports (medium)

`audit_logs.resource_id` is `UUID NOT NULL`; both export functions inserted `ids.join(',')` with a
service-role client and discarded `{ error }`. A single-id export happened to be a valid uuid;
every real export (the web route sends up to 100 case ids; WebADS always sends an array) failed the
insert silently. The PHI audit trail was empty for exactly the exports that matter.
Fix: one row per exported resource id, and the export now fails closed (500) if the audit insert
errors.

### 2. The PDF header names whoever the request says (low)

`generate-pdf` printed `Resident:` and `Tenant:` from the POST body. Direct callers could produce a
report labelled with another person or institution while the rows stayed their own (RLS). The Next
route passed profile values, so the web path looked right, but the trust decision was in the
request. Fix: the identity is read from the caller's profile row; the body fields are ignored.

## Rejected

- **A resident exports another resident's cases via the edge function.** The function's query has
  no resident predicate, but it runs on the caller's user-scoped client, so `case_entries` RLS
  returns only the caller's rows (and a supervisor's tenant by design).
- **CSV formula injection.** `escapeCsvCell` prefixes a quote before testing for commas/quotes, and
  all four CSV routes use it.
- **Signed URL for another tenant's object.** The CI script executes `createSignedUrl` with real
  JWTs and a tenant B path; Storage refuses it. This closes E1 loop 8's residual 3: the path is
  exercised at the API, not just the policy.

## Coverage statement

Loop 3's ledger covered the storage policy family and found nothing; this run seeds the export
paths fresh and marks the storage units as previously covered. No prior confirmed record was
re-opened. E1 loop 10's weak storage-folder-listing plan at 5 k objects is a performance item, not
a security boundary, and is left to E5; this loop did not close it.

## Residual and gaps

1. The audit rows are written by a service-role client in the function; a total database outage
   still returns a 500 rather than an export, which is the intended fail-closed behaviour but has
   no dedicated test (the shape is unit-tested, the DB failure path is not).
2. The exports have no browser-level end-to-end test; the HTTP matrix now covers the CSV role and
   tenant rows (CSV1–CSV3), and the PDF/WebADS functions are covered by the unit test plus source
   trace, not by a live invocation.
3. The bucket's MIME allow-list is the server control; HEIC uploads rely on the browser-sent type
   matching the allow-list, and content sniffing is not performed.
