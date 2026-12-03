# Architecture — elogbook mobile API and app (SKILLS25 loop 11)

Source ref: `c30a2f7` (PR #58 head), branch `skills25-loop11-mobile-api`. Scope: the Expo app's
session and key storage, deep links, notification and push handling, PHI at rest on the device, the
sign-out disposal path, `POST /api/mobile/v1/cases/[id]/submit`, `/api/platform/mobile`,
`/api/[tenant]/admin/mobile` (the mobile path only), `push_tokens`, and the shared submit core.
Loops 1, 3, 5 and 9 already covered bearer validation, tenant isolation, signed storage URLs and the
admin/platform guards; those units appear here with the overlap named and only the mobile path
audited on top.

## Product and principals

A multi-tenant residency logbook with a web control plane and an Expo client. The mobile app
authenticates with Supabase (GoTrue) and talks to Supabase directly for reads and the durable
outbox, plus one bearer API route for submission. Lower-trust principals relevant here: a second
person using the same handset after a sign-out, a suspended account holding a still-valid token, a
caller of another tenant, and an app on the device that can send `elogbook://` intents.

## Stack and deployment

- Expo Router app, Supabase JS client with a SecureStore storage adapter.
- Device PHI envelope: AES-256-CBC + HMAC-SHA-256 (Encrypt-then-MAC) with a per-install 32-byte key
  in the platform keychain. SQLite is a normal WatermelonDB adapter with no SQLCipher; field-level
  sealing is the at-rest control, and the full pull sync is off in production.
- Server: Next route handlers with the caller's session or a validated bearer; RLS and the
  SECURITY DEFINER RPCs (`submit_case`, `submit_case_operation`) are the data authority.
- Push: Expo Push API from the web (`lib/notifications.ts` and the tenant broadcast), device tokens
  in `push_tokens` (RLS-scoped per user and tenant).

## Controls and entry surfaces

- **Session**: `bootSession` resolves a server capability snapshot (profile/tenant/status/policy)
  before protected routes render; suspended accounts get no write scope. Role display hints from
  `user_metadata` are never used for authorization.
- **Route guards**: a single map for tabs, menu and notification navigation; mutating targets need
  a fresh snapshot; unknown hosts and admin consoles are refused. The approval screen also checks
  the role, and every data path ends in RLS or a constrained RPC.
- **Deep links**: `elogbook://` and `https://elogbook.app` are parsed against an allow-list; a case
  id becomes a query parameter read under the caller's RLS.
- **Notifications**: payload types map to allow-listed routes; `deep.link` URLs pass `guardDeepLink`.
  The payload carries a case UUID and staff names, not patient identifiers.
- **Device at rest**: draft and outbox are AEAD envelopes under per-account scoped keys; the key is
  SecureStore-only; legacy plaintext stores are migrated/deleted at boot (F2 fixed the missing boot
  caller).
- **Push tokens**: `push_tokens_own` enforces `user_id = auth.uid()` and `tenant_id = get_tenant_id()`
  on every write. The token is per install, so the handover path needs a device-scoped operation
  (F1: `register_push_token`).
- **Mobile API**: `authenticateMobileRequest` validates the bearer with GoTrue and the profile's
  auth epoch; the submit route bounds the id, rate-limits per user+case, and delegates to the same
  core as the web (ownership/role, draft state, tenant status, subscription, RPC).

## Trust boundaries

1. Device app data ↔ keychain: the AEAD key is the boundary; a plaintext legacy key is the F2
   defect.
2. Account A ↔ account B on one install: scoped storage keys plus the push-token row; F1 is the
   row that did not move.
3. Authenticated member ↔ tenant data: RLS and `get_tenant_id()`; the mobile queries never take a
   tenant from user-editable metadata.
4. Bearer holder ↔ web API: GoTrue validation + epoch, then the same case rules as the web.
5. Platform operator ↔ global mobile controls: `requirePlatformAdmin` at AAL2; config is read-only
   to tenants.
6. Notification sender ↔ device: Expo is a processor; payload content is limited to a case id and
   staff names.

## Coverage limits

No local Supabase CLI/Docker stack was available, so the pgTAP suites ran in CI (the PR's db-tests
job) rather than locally. No handset was available, so the app-switcher snapshot (F3) is
`needs_validation`, and notification delivery to a second user's device is inferred from the
source and the DB test rather than observed on a phone. The search was source-first; no production
endpoint was probed and no real push was sent.
