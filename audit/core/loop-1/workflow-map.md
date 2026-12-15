# CORE loop 1 — case / approval / admin / tenant workflow map

Date: 2026-12-03 (Africa/Cairo)
Base: `620cef1` (PR #74, E2 loop 6) · Branch: `core-loop1-workflow-map`
Scope: read-only map of the shipped workflow. No product code, no migration, no dependency.
Every claim below cites the file, route or database object that owns it. Where the code is
inconsistent, the inconsistency is named in §6 rather than resolved here.

## 1. Status model

`case_entries.status` values: `draft`, `pending`, `approved`, `rejected`.

Authoritative transition matrix — trigger `public.enforce_case_status_transition()`
(`supabase/migrations/20261201000400_e1_case_status_guard.sql`):

| From | To | Who | Mechanism |
| --- | --- | --- | --- |
| draft | draft | owner resident (edit) | RLS `Resident updates own draft entries only` |
| draft | pending | owner resident (or privileged) | RPC `submit_case` (or privileged direct update) + lapsed guard |
| draft | approved | individual tenant submit | `auto_approve_individual()` trigger sets the approve GUC |
| pending | approved | supervisor+ | RPC `approve_case` only (GUC `app.case_status_rpc=approve:<id>`) |
| pending | rejected | supervisor+ | RPC `reject_case` only (GUC `app.case_status_rpc=reject:<id>`) |
| rejected | draft | owner resident (resubmit) | inside RPC `submit_case` |
| approved | — | nobody | immutable |

Direct writes into `approved`/`rejected` are refused by the trigger unless a transition RPC set
the transaction-local GUC. `submit_case_operation` (mobile durable queue) never writes status.

## 2. Feature 1 — resident case entry (web + mobile)

| Step | Path / object | Role | State rule |
| --- | --- | --- | --- |
| Open the form | `apps/web/app/(authenticated)/[tenant]/cases/new/page.tsx` | resident, supervisor | role gate `CASE_CREATE_ROLES`; subscription `past_due`/`unpaid` → read-only page; `check_case_quota` → upgrade page |
| Form component | `apps/web/components/ClientCaseForm.tsx` → `CaseForm.tsx` | resident | template fields from `case_templates.fields`; draft vs direct submit switch (`initialStatus`) |
| Save draft | `CaseForm.tsx` `supabase.from('case_entries').insert({...status:'draft'})` | resident | RLS `Authenticated users can insert own entries` (tenant + own `resident_id`), `no_inserts_for_lapsed_tenants` |
| Log case | `CaseForm.tsx` insert as `draft`, then `POST /:tenant/cases/:id/submit` | resident | supervisor+ insert as `approved` directly (`initialStatus`) |
| Web submit | `apps/web/app/(authenticated)/[tenant]/cases/[id]/submit/route.ts` → `apps/web/lib/cases/submit-entry.ts` | owner or supervisor+ | CSRF, tenant-slug check, rate limit, then shared core |
| Mobile submit | `apps/web/app/api/mobile/v1/cases/[id]/submit/route.ts` (+ `apps/mobile/lib/mobile-api.ts`) | bearer token | same shared core; fallback calls `submit_case` directly |
| Shared core | `submitDraftEntry()` | — | rejects `deleted_at`, status outside `{draft,rejected}`, inactive profile/tenant, lapsed subscription; owner or supervisor+; RPC `submit_case`; inserts one `approval_requests` row per supervisor/director; `case.submitted` webhook + push |
| DB submit | RPC `submit_case(p_entry_id)` (`20261201000400_e1_case_status_guard.sql:225`) | authenticated | `FOR UPDATE`; own case or supervisor+; same tenant; status `draft` or `rejected`; subscription check; rejected → draft → pending; returns `{status, auto_approved}` |
| Individual auto-approve | trigger `auto_approve_individual()` | — | pending on an `individual` tenant → approved |
| Draft edit | `apps/web/app/(authenticated)/[tenant]/cases/[id]/edit/page.tsx` + `components/CaseEditForm.tsx` | owner resident | `entry.status !== 'draft'` → error page; RLS update policy also only `status='draft'` |
| Detail actions | `apps/web/app/(authenticated)/[tenant]/cases/[id]/page.tsx` | owner resident | actions rendered only for `draft` (edit + submit) and `approved` (request verification). **Rejected renders no action.** |
| Duplicate | detail page → `cases/new?duplicateFrom=` | any reader | new draft copy |

## 3. Feature 2 — supervision

| Step | Path / object | Role | Rule |
| --- | --- | --- | --- |
| Queue page | `apps/web/app/(authenticated)/[tenant]/approvals/page.tsx` → `components/approvals/ApprovalsDashboard.tsx` | supervisor, director, institution_admin, admin | reads `case_entries` `status='pending'` for the caller's tenant, embeds `approval_requests` |
| Approve / reject | `POST /api/[tenant]/approvals/action` | supervisor, director, institution_admin, admin | CSRF, IP rate limit, session epoch, profile tenant must equal URL slug, entry tenant must equal profile tenant, then RPC |
| DB approve | RPC `approve_case(p_entry_id,p_supervisor_id,p_comment)` | supervisor+ | role from JWT, `p_supervisor_id=auth.uid()`, row lock, tenant check, status must be `pending`, `already_reviewed` otherwise; upserts the actor's approval row |
| DB reject | RPC `reject_case(...)` | supervisor+ | same guards; sets `rejected`; upserts the actor's row |
| Notification | route inserts `notifications` row for `entry.resident_id` | — | body = comment |
| Webhook | route `after()` → `case.approved` / `case.rejected` | — | best effort, logged on failure |
| Push | `notifyCaseApproval()` in `after()` | — | best effort |
| Audit | trigger `audit_case_entry()` on `case_entries` INSERT/UPDATE/DELETE | — | status change rows in `audit_logs` (PHI-redacted) |
| Verification request | `apps/web/app/(authenticated)/[tenant]/cases/[id]/request-verification/route.ts` | owner resident, approved case | CSRF, rate limit, entry owner, `approval_requests` read, supervisor lookup via service role, insert `pending` rows |
| Multi-supervisor | `approval_requests` unique `(entry_id, supervisor_id)` (`00011_critical_schema_fixes.sql`) | — | submit inserts one row per supervisor/director |

## 4. Feature 3 — institution control

| Action | Path / object | Role | Rule |
| --- | --- | --- | --- |
| Invite | `POST /api/[tenant]/admin/invite` + `tenant_invites` + `handle_new_user` + `accept_tenant_invite` | institution_admin, admin | roles resident/supervisor at invite; expires per E2 loop 6 |
| List users | `GET /api/[tenant]/admin/users` | institution_admin, admin | tenant-scoped |
| Update user | `PATCH /api/[tenant]/admin/users/[id]` | institution_admin, admin | same tenant; `admin` role only assignable by `admin`; last-admin guard `assertNotLastTenantAdmin` |
| Assign role | `POST /api/[tenant]/admin/assign-role` | institution_admin, admin | same tenant; bumps `auth_epoch` and app metadata |
| Deactivate / reactivate / reset password | `POST /api/[tenant]/admin/users/[id]/action` | institution_admin, admin | same tenant; deactivate bans the auth user and clears push tokens |
| Templates | `/api/[tenant]/templates*` + `components/TemplateBuilder.tsx` | institution_admin, admin (write) | `case_templates` tenant-scoped; global templates readable |
| Rotations | `/(authenticated)/[tenant]/rotations/page.tsx` + `components/RotationForm.tsx` (`rotations` insert) | institution_admin/director per RLS | tenant-scoped |
| Reports | `/(authenticated)/[tenant]/reports/**` + `/api/[tenant]/reports/*.csv` | supervisor+ (see each route) | tenant-scoped reads |
| Audit export | `/api/[tenant]/audit/export` | institution_admin, admin | tenant-scoped, audited |

## 5. Feature 4 — tenant lifecycle

| Action | Path / object | Role | Rule |
| --- | --- | --- | --- |
| Create tenant | `POST /api/platform/tenants` | platform admin (`requirePlatformAdmin`) | slug validation + reserved slugs; service-role insert with `mrn_hash_salt`; audit `create_tenant` |
| Onboard | `apps/web/app/onboarding/page.tsx` | authenticated profile | name/specialty, `onboarding_completed` |
| Status (suspend/reactivate/archive) | `POST /api/platform/tenants/[id]/status` | platform admin | optimistic concurrency, audit `tenant_status_change` |
| Suspension enforcement | `submitDraftEntry` tenant status check; `no_inserts_for_lapsed_tenants` + `block_lapsed_tenant_submit` cover lapsed **subscription**, not tenant `status` | — | see gap G6 |
| Isolation | RLS `tenant_id = get_tenant_id()` on case/admin tables; `requireTenantAdmin`; platform authority via `platform_admins` only | — | E1 matrix covers cross-tenant reads/writes |
| Offboard | tenant `archived` status + retention/delete jobs (E3/SKILLS25 loop 23) | platform admin | not a case-workflow path |

## 6. Confirmed defects and gaps found by reading (to be fixed in loops 2–5)

1. **Rejected case is a dead end in the UI (high).** The detail page renders edit/submit only for
   `draft` (`cases/[id]/page.tsx` actions block), and the edit page refuses any non-draft
   (`cases/[id]/edit/page.tsx`: `Only draft cases can be edited.`). The shared submit core and the
   RPC both accept `rejected` (`submit-entry.ts`; `submit_case` reopens rejected → draft → pending),
   so the server can resubmit but the resident has no button and cannot correct the case.
2. **`request-verification` misreads approval history (high).** The route reads
   `approval_requests` with `.maybeSingle()` and ignores the error. Every approved institution case
   already has at least one approval row (created by submit + approve), so:
   - one row → `existingRequest` truthy → every verification request answers
     “Verification already requested” (the feature only works for auto-approved individual cases);
   - two or more rows (multi-supervisor tenant) → PostgREST returns a multi-row error with
     `data=null`, the route treats it as “no request” and inserts duplicate pending rows.
3. **Stale approval rows (medium).** `approve_case`/`reject_case` upsert only the acting
   supervisor's row. Every other supervisor's row created at submit stays `pending` forever, so the
   case history and `request-verification`'s existence check are permanently wrong.
4. **No explicit rejected-action affordance for mobile.** `apps/mobile` relies on
   `submitDraftEntry`; it has the same server support but the case screen exposes submit only from
   draft (see `apps/mobile` case screens in loop 2).
5. **Suspension does not block case writes (medium, loop 5).** `tenants.status='suspended'` is
   checked in `submitDraftEntry` but not in the RLS insert policy or `approve_case`; a suspended
   tenant's resident can still insert a draft and a supervisor can still approve/reject.
6. **Approval decision audit is indirect (low).** Decisions reach `audit_logs` through the
   `case_entries` trigger only; the acting supervisor, comment and `approval_id` are not in the
   audit row (they are in `approval_requests`).

## 7. State × role summary

| Action | anon | resident (owner) | resident (other) | supervisor | director | institution_admin | admin | platform admin | cross-tenant |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Create draft | deny | allow | allow (own) | allow | allow | allow | allow | deny | deny |
| Edit draft | deny | allow | deny | deny (RLS) | deny | deny | deny | deny | deny |
| Submit draft | deny | allow | deny | allow | allow | allow | allow | deny | deny |
| Edit rejected | deny | deny (UI+RLS) | deny | deny | deny | deny | deny | deny | deny |
| Resubmit rejected | deny | allow (API only) | deny | allow | allow | allow | allow | deny | deny |
| Approve/reject pending | deny | deny | deny | allow | allow | allow | allow | deny | deny |
| Request verification | deny | allow (approved, no rows) | deny | deny | deny | deny | deny | deny | deny |
| Invite / assign role / deactivate | deny | deny | deny | deny | deny | allow | allow | deny | deny |
| Create/suspend tenant | deny | deny | deny | deny | deny | deny | deny | allow | — |
