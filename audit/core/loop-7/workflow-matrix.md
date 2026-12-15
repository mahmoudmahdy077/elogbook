# CORE — five-feature workflow matrix (final)

The five features from `CORE.md` § *What counts as a main feature*, with the path that owns each
transition, the state rule and the test that proves it at the loop 7 head (`1693e5e` + loop 7).

| # | Feature | Path / owner | Transition or rule | Test |
| --- | --- | --- | --- | --- |
| 1 | Resident case entry | `cases/new`, `cases/[id]`, `cases/[id]/edit`, `components/CaseForm.tsx`, `CaseEditForm.tsx`, `lib/cases/submit-entry.ts`, `submit_case` RPC; mobile `api/mobile/v1/cases/[id]/submit` | create → `draft`; edit draft; submit `draft → pending`; `rejected → draft` on edit then `pending`; individual auto-approve; quota/lapsed/suspended refusals | `core_01_resident_case_entry.sql`, `CaseEditForm.rejected.test.tsx`, submit route tests, acceptance chain step 3, HTTP matrix |
| 2 | Supervision | `approvals/page`, `api/[tenant]/approvals/action`, `approve_case`/`reject_case`, `resolve_approval_queue`, `ensure_pending_approvals` | `pending → approved/rejected` by one reviewer; second reviewer `already_reviewed`; comment, notification, webhook, audit; all pending rows resolved; verification request | `core_02_supervisor_decisions.sql`, approvals route tests, acceptance chain steps 4–8, request-verification test |
| 3 | Institution control | `admin/invite`, `admin/assign-role`, `admin/users*`, `templates*`, `rotations` RLS, `reports` page/RPC | invite binds tenant+role; role change/deactivation bump auth_epoch; template director+ writes; resident cannot write rotations; reports tenant-scoped | `core_04_institution_control.sql`, templates session-guard tests, auth-status test, HTTP matrix |
| 4 | Tenant lifecycle | `platform/tenants`, `platform/tenants/[id]/status`, `tenants.status`; `enforce_tenant_active_case_write` | active/institution/individual; suspended/archived block create/submit/approve; no cross-tenant reads/writes | `core_05_tenant_lifecycle.sql`, HTTP matrix T1, CORE-5 route tests |
| 5 | Security of the flows | `getAuthContext`, `enforceSessionEpoch`, `requireTenantAdmin`, `requirePlatformAdmin`, RLS on case/approval/admin tables, `phi-reveal` | status/epoch/tenant/role checked on every write; PHI leaves only through the audited reveal; CSRF/rate limits on mutations; replay/concurrency guarded | `audit/core/loop-6` (18 units, 1 finding fixed), E1 matrix, `phi-reveal` tests, `core_03`/`core_05` |

## Loop 7 chain

The scripted chain in `chain.md` exercises features 1–4 in one run and ends with the cross-tenant
denial from feature 5. It is green (5/5 acceptance tests, 2 files).
