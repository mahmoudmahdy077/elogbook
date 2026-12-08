# Findings detail

## auth.mfa-recovery.issue-aal1 — MFA recovery codes can be minted from an AAL1 session

issue_mfa_recovery_codes() only checked auth.uid(), so a stolen password session at AAL1 could mint ten recovery codes. The recovery route deliberately accepts AAL1; consuming one code removes every TOTP factor, so a password-only session can strip the second factor.

**Root cause:** The SECURITY DEFINER issuance function trusted any authenticated caller and never compared the JWT aal claim or checked that a verified factor existed.

**Intended:** Recovery codes are minted only after a successful TOTP challenge (AAL2) for a user with a verified factor; consumption remains available at AAL1 as the lost-factor path.

**Trace:**
- entrypoint: `supabase/migrations/20261202000300_e2_mfa_recovery.sql:40` — Function callable by authenticated; only auth.uid() is checked.
- propagation: `apps/web/app/api/auth/mfa/recovery/route.ts:29` — The route accepts AAL1 by design (requireMfa:false) and consumes a code.
- sink: `apps/web/lib/supabase/mfa-admin.ts:29` — Consuming a valid code deletes every TOTP factor for the user.

**Evidence:**
- `supabase/migrations/20261202000300_e2_mfa_recovery.sql:47` — Issuance reads auth.uid() only; no aal or factor check in the shipped body.
- `supabase/tests/e2_04_recovery_aal2.sql:30` — The new test shows AAL1 issuance must be refused; it failed before the fix migration.
- `supabase/migrations/20261202000400_e2_recovery_aal2.sql:24` — Fix requires aal2 and a verified factor before minting.

**Fix:** Require the JWT aal claim to be aal2 and a verified factor before minting codes; keep consumption at AAL1 with single-use, rate limiting and factor removal.
