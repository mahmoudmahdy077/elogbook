# Security audit report — auth and session (SKILLS25 loop 1)

**Repo:** mahmoudmahdy077/elogbook
**Source ref:** `d7bb14a` (PR #47), branch `skills25-loop1`
**Profile:** scoped full audit of authentication and session (web + mobile); no prior security-audit ledger exists for this repo.
**Coverage:** 23 ledger units, all `covered`; 1 confirmed, 2 needs-validation, 2 rejected.
**Validators:** `validate-coverage-ledger.cjs` PASS (23 units); `validate-findings.cjs` PASS (5 records).

## Confirmed

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| F-1 `auth.mfa-recovery.issue-aal1` | medium | `issue_mfa_recovery_codes()` minted codes for any authenticated caller. A stolen AAL1 (password-only) session could obtain ten codes and prescribe one to remove every MFA factor. | Migration `20261202000400_e2_recovery_aal2.sql` requires `aal = aal2` and a verified factor; consumption stays AAL1. Red test `e2_04_recovery_aal2.sql` (AAL1 and factor-less AAL2 returned codes before; 42501 after). |

Likelihood is medium (stolen session/password required); impact is high (MFA removed); overall medium.

## Needs validation

| ID | Question | Blocker | Plan |
| --- | --- | --- | --- |
| NV-1 `auth.cookies.secure-deployment` | Is `Secure` set on production session cookies? | `getAuthCookieOptions` derives `secure` from the deployed `NEXT_PUBLIC_SITE_URL`; the value is not in the repo. | Owner reads the Vercel env or a production `Set-Cookie` header. |
| NV-2 `auth.rate-limits.gotrue` | Is there account-level brute-force protection? | GoTrue `rate_limit_*` values only exist in the hosted dashboard; `/auth/v1/settings` does not return them. | Owner reads the Auth rate limits, or a test project runs 20 wrong-password attempts across IPs. |

## Rejected

| ID | Claim | Reason |
| --- | --- | --- |
| R-1 `auth.login.enumeration` | Login reveals account existence | `loginAction` returns one generic error for every failure; no timing proof. |
| R-2 `auth.csrf.post-routes` | Auth POSTs accept cross-site requests | Middleware origin/Referer check runs for every non-GET; SameSite=Lax; route-level checks where needed. |

## Coverage summary

All 23 units (login, signup, callback, signout, self/admin reset, invite and `handle_new_user`, MFA enroll/verify, recovery route and RPCs, session guard, middleware, cookies, auth_epoch, mobile bearer/storage, platform guard and factor reset, CSRF, rate limits, auth config, SSO/SCIM stubs) have source checks and status `covered`. Each unit's paths and invariant are in `coverage-ledger.json`; findings in `findings.json`; trace/evidence line references are in `FINDINGS-DETAIL.md` once promoted from the records.

## Verification

- Confirmed finding reproduced in the local Supabase database: AAL1 issuance returned codes before the fix; `e2_04` fails 2/4 without the migration and passes with it.
- The HTTP matrix keeps its AAL2/AAL1 recovery rows: M3 issues at AAL2, M7 consumes at AAL1, M8 reuses and is refused.
- No production endpoints were contacted; no credentials or production data were used.

## Limitations

- This is a scoped audit of authentication and session only. Tenant isolation, storage, billing, edge functions and CI are later loops.
- Hosted GoTrue configuration and production cookie flags remain `needs_validation`; severity is not assigned to them.
- Local execution used the CI Supabase stack; no fuzzing or browser-driven testing was performed.

## Run metadata

- Source ref reviewed: `d7bb14a` (PR #47).
- Audit branch: `skills25-loop1`.
- Local checks: pgTAP `e2_03`/`e2_04`, HTTP matrix, validators; no production access.
