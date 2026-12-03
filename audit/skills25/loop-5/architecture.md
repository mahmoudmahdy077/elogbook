# Architecture — elogbook storage, uploads and exports (SKILLS25 loop 5)

Source ref: `c02794e` (PR #51 head), branch `skills25-loop5-storage-exports`. Scope: every storage
bucket and policy, signed-URL creation, upload validation, the mobile upload adapter, the CSV report
exports, the `export-pdf` route, the `generate-pdf` and `webads-export` edge functions, and metadata
leakage through listing, headers and error text. Profile `standard`, scoped.

## Product and principals

A multi-tenant residency logbook. Case files live in one private Supabase Storage bucket
(`case-attachments`); case metadata lives in `case_attachments`. Exports are the only path that
takes clinical rows out of the tenant: CSV summaries for program staff, a per-case PDF for the
resident, and an ACGME WebADS XML for supervisors and above. Lower-trust principals: an
authenticated resident (own cases only), a supervisor/director/admin (tenant), an anonymous
visitor (no bucket access), and the edge functions, which run as the caller with anon key + bearer
and use service_role only to write audit rows.

## Stack and deployment

Next.js route handlers (`apps/web/app/api/[tenant]/...`) run with a server Supabase client bound
to the caller's cookies; the Expo app talks to Storage and PostgREST directly. Two Deno edge
functions (`generate-pdf`, `webads-export`) authenticate the bearer with `_shared/auth.ts`, take
`tenant_id` from `app_metadata`, and read case rows through a user-scoped client, so RLS is the
row filter; both write `audit_logs` with a service-role client because authenticated cannot insert
there. CI runs the storage signed-URL script against a local stack (`scripts/verify-storage-signed-url.mjs`)
and the HTTP matrix.

## Controls and entry surfaces

- **Bucket**: `case-attachments`, `public = false`, 20 MB limit, MIME allow-list
  (jpeg/png/gif/webp/heic/heif/pdf/doc/docx/text/csv). Only one bucket exists; avatars and other
  buckets were checked for in migrations and are absent.
- **Object policies**: SELECT/INSERT/DELETE require `foldername[1] = current_tenant_slug()` and
  either supervisor+ or `foldername[2]` in the caller's own case ids; UPDATE (E1) pins the tenant
  folder and the owner predicate, so a rename cannot cross tenants or residents.
- **Signed URLs**: created client-side with the user's session for 60 s
  (`CaseAttachments.tsx`, mobile `attachments-store.ts`); Storage evaluates the SELECT policy at
  signing time, and the CI script proves a tenant B path is refused.
- **Upload validation**: web checks a 10 MB client limit, sanitises the filename
  (`[^\w.-]+ → _`), builds `{slug}/{caseId}/{uuid}-{name}` and uploads with `upsert:false`; the
  mobile adapter checks MIME (4 types), size against the real byte length, and rejects `..`,
  `/`, `\` and token-like names. The bucket's size and MIME limits are the server-side control.
- **CSV exports**: four routes (`status`, `specialty`, `duty-hours`, `evaluations`), each
  rate-limited by IP, session-epoch checked, tenant-slug checked against the profile, and gated to
  supervisor+; every cell goes through `escapeCsvCell`, which neutralises leading `= + - @ \t \r`.
- **PDF export**: the Next route authenticates, checks the epoch, rate-limits per user, requires
  the tenant slug to match, selects only the caller's own approved cases, and calls the edge
  function with the user token. The edge function re-authenticates, rate-limits per user, and
  reads the cases with the user client (RLS-scoped) plus an explicit tenant filter.
- **WebADS export**: supervisor+ only, `tenant_id` must equal the claim, rows filtered by tenant,
  resident ids, approved/pending, not deleted, max 500 residents / 10 000 cases.

## Source-to-sink paths that matter

1. **Browser → Storage → object policy** for upload, rename, delete and signed URL. Path-based
   tenancy, backed by `case_entries` ownership.
2. **Browser → report route → CSV**; the control is the role gate plus tenant comparison, and the
   data is aggregated counts or tenant-scoped rows.
3. **Browser → export route → edge function → PDF/XML**; the edge function's row scope depends on
   the user client's RLS, and its audit write is the record that a PHI export happened.

## Prior coverage

Loop 3's ledger covered the storage policy family (`p2_31`, `p2_32`, the object policies) and found
nothing; it did not exercise the export paths. E1 loop 8 left `createSignedUrl` unexecuted at the
API level — that script is wired into CI (`.github/workflows/ci.yml`, "Storage signed-URL tenant
isolation (HTTP)") and ran green in loop 3's db-tests. E1 loop 10's storage-folder-listing plan at
5k objects is not a security boundary and is left to E5. This run seeds fresh units with
`prior_status: none` for the export paths and marks the storage units `prior_covered_same_source`
where loop 3 already covered them.

## Companion selection

`DATA-ISOLATION-AND-LIFECYCLE.md` (Core discipline, Universal moves, Validation rules) — object
versions, signed references and export scope. `CLOUD-AND-DEPLOYMENT.md` excluded: the bucket
configuration is in migrations and mirrored in the live project; provider retention is not a
boundary here. `WEB-PROTOCOL-AND-AUTH.md` excluded: cookie and token hardening is loop 1.
