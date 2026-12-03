# Mobile API and app — security audit report (SKILLS25 loop 11)

Target: `mahmoudmahdy077/elogbook` at `c30a2f7`, branch `skills25-loop11-mobile-api`. Profile:
scoped standard (mobile subsystem, plus the routes/tables it reaches). 32 coverage units, all
in-scope surfaces accounted for; both validators exit 0.

## Result

| Verdict | Count | Items |
| --- | --- | --- |
| confirmed | 2 | push-token handover (medium), legacy plaintext draft (low) |
| needs_validation | 1 | app-switcher snapshot (no severity) |
| rejected | 3 | cold-start deep link, direct-upsert token takeover, push-payload PHI |

## Confirmed

### F1 — a shared phone keeps the first account's push token (medium)

Expo push tokens are per install. `registerPushToken` upserted on `token`, and `push_tokens_own`
requires `user_id = auth.uid()` on the conflicting row, so the next account's registration is
denied while the first account's approval notifications keep arriving on the device. Sign-out only
cleared the badge. Fixed by a `register_push_token` SECURITY DEFINER RPC (active membership in the
JWT tenant, delete-then-insert), the client calling it, and `unregisterPushToken()` before sign-out.

- Red (`40aa8fc`, db-tests): `died: 42883: function public.register_push_token(unknown, unknown) does not exist`; `Tests: 7 Failed: 5`.
- Green: `p3_06_push_token_handover.sql` 7/7; `push-registration.test.ts` red 2 failed → green 2 passed.

### F2 — an upgraded install can keep a plaintext PHI draft (low)

`migrateLegacyDraftOnce()` had no boot caller; only the log-case screen mount deleted
`case_form_draft`. Fixed with `runLegacyMigrationsOnce()` in sync init, covering the draft and the
legacy audit buffer.

- Red: `runLegacyMigrationsOnce is not a function` (1 failed, 5 passed).
- Green: `legacy-migration.test.ts` 6/6.

## Needs validation

**F3 — app-switcher snapshot.** No privacy overlay is mounted on `AppState` inactive/background, so
the OS recents thumbnail may show a case screen with MRN/DOB. The exact capture timing is OS and
device policy; validate on a test handset (iOS and Android) and, if confirmed, add an opaque
overlay on inactive/background.

## Rejected

- **Cold-start deep link bypasses `guardDeepLink`.** True for the warm listener only; every cold-
  start target re-checks the role or is RLS/RPC-bound, so no data boundary is crossed.
- **Direct upsert takes over another user's token.** The UPDATE half of `push_tokens_own` denies it;
  the real defect is the blocked legitimate handover (F1).
- **Push payloads carry patient data.** They carry a case UUID and staff names; no MRN, DOB or
  field values, and the recipient is already a party to the case.

## Coverage notes

The bearer route, the mobile guards and the tenant/push tables each have a named overlap with
loops 1/3/5/9 in the ledger. `apps/web/app/api/mobile/**` contains only the submit route; the app
reads cases directly from Supabase under RLS. The full SyncEngine pull path is test-only
(`FULL_SYNC_ENABLED` unset), so the local SQLite sealing contract is enforced on the app's own
create/update path and the durable queue.

## Residual risk (three weakest points)

1. The app-switcher snapshot (F3) is unverified on a device; iOS cannot block screenshots at all,
   so a real fix must cover the resume/recents path, not only `expo-screen-capture`.
2. `register_push_token` trusts the exact Expo token as proof of device possession. A leaked token
   could be claimed by another authenticated account (moving pushes, not reading them); Expo
   tokens are high-entropy secrets and the alternative would need a device-attestation service.
3. Legacy removal still leaves a one-release tail: `offline-queue.flushQueue`, `crash-recovery` and
   `db/storage` are dormant but exported, and a future screen could call them. Their headers say
   DORMANT; deletion needs its own release evidence.

## Next input

Loop 12 per the SKILLS25 table. For this surface: validate F3 on a handset; add a device-level push
token attestation if the shared-device risk is not acceptable; delete the dormant plaintext stores
after the migration window.
