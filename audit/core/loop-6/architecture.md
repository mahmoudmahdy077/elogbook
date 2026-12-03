# CORE loop 6 — architecture of the core workflow

Scope: the security boundaries of the workflow shipped in CORE loops 2–5, at base `0fdc27f`.
Not the whole application: billing, SSO/SCIM, platform page editor, mobile UI and the design
surfaces are out of scope.

## 1. Trust boundaries

```
browser / Expo ──(cookie or bearer JWT)──► Next.js route handler ──► Supabase (PostgREST + RPC) ──► Postgres
      │                                          │                        │
      │                                          │                        └─ RLS + SECURITY DEFINER + triggers
      │                                          └─ getUser(), enforceSessionEpoch()/requireTenantAdmin(),
      │                                             CSRF, rate limit, tenant-slug check
      └─ Next.js server components: getAuthContext() (status, epoch, MFA)
```

Three kinds of authority:

1. **Server components** under `(authenticated)/[tenant]` run the tenant layout's
   `getAuthContext()` first (account status, token epoch, MFA for privileged roles), then the page's
   own tenant/owner checks. API routes do not sit behind that layout and must call
   `enforceSessionEpoch()`/`requireTenantAdmin()` themselves.
2. **Route handlers** add CSRF origin validation and a rate limit, then call RLS-bound Supabase
   clients. Service-role clients are used only for tenant-scoped admin lookups/writes after the
   route has established the caller.
3. **Postgres** is the final authority: RLS predicates on `tenant_id = get_tenant_id()`, role
   policies, the case status guard, the actor binding in `approve_case`/`reject_case`, the
   tenant-active trigger, cron/retention jobs, and SECURITY DEFINER functions with pinned
   `search_path`.

## 2. Surfaces in scope

| Area | Entry points | Authority |
| --- | --- | --- |
| Resident entry | `cases/new`, `cases/[id]`, `cases/[id]/edit`, `submit/route.ts`, `lib/cases/submit-entry.ts` | getAuthContext, owner check, RLS insert/update, `submit_case` RPC, tenant-active trigger |
| Mobile entry | `api/mobile/v1/cases/[id]/submit` | bearer validation (`mobile-auth`), epoch compare, shared submit core |
| Supervision | `approvals/page`, `api/[tenant]/approvals/action` | layout guard, role/tenant checks, `enforceSessionEpoch`, `approve_case`/`reject_case` row lock |
| Verification | `cases/[id]/request-verification` | getUser, **finding**: missing session/tenant guard → fixed here |
| Institution | `admin/invite`, `admin/assign-role`, `admin/users*`, `templates*`, `rotations` | requireTenantAdmin, tenant-filtered service-role lookups, RLS director+ policies |
| Reports | `reports/page`, `get_report_counts`, CSV exports | getAuthContext, RPC `get_tenant_id()` guard |
| Tenant lifecycle | `api/platform/tenants`, `.../[id]/status` | requirePlatformAdmin (registry + AAL2), audit |
| PHI | `cases/[id]/phi-reveal` | session guard, tenant/owner check, `phi_view` write before returning identifiers |

## 3. Invariants checked

- A resident can only read/write their own rows; supervisor+ only their tenant (RLS + route checks).
- A case transition happens only through `submit_case`/`approve_case`/`reject_case`, with the status
  guard GUC; a second decision returns `already_reviewed`.
- A suspended/archived tenant cannot start or move a case (trigger + route mapping).
- An invite binds a pending, unexpired row to the inviting tenant/role once.
- Account status and token epoch are checked wherever a write or admin read happens; the one route
  that missed it is fixed in this loop.
- Templates/rotations are director+ writes with tenant predicates; reports and PHI reads are
  tenant-scoped and audited.

## 4. Data and audit

- `case_entries` and `approval_requests` are tenant-scoped; `audit_case_entry` writes status changes
  to append-only `audit_logs`.
- `phi_view` records raw-identifier reveals through the reveal route.
- The recorded owner decision from SKILLS25 F4 (raw PHI columns still readable by supervisor+ through
  PostgREST) is unchanged and not reopened in this loop; the reveal route itself is correct.

## 5. Coverage

18 ledger units: 17 covered, 1 candidate carrying the verification-route finding. See
`coverage-ledger.json` and `findings.json`; the fix and its tests are in this PR.
