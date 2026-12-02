# Security audit report — admin and platform routes (SKILLS25 loop 9)

- Target: mahmoudmahdy077/elogbook at `eca2c24`, branch `skills25-loop9-admin-platform`.
- Coverage: 18 ledger units, all covered; 4 findings — 0 confirmed, 4 rejected; 0 needs-validation.
- No code change stands: the one candidate that looked confirmed was rejected after checking GoTrue's source.

## Correction (2026-12-02)

The first version of this report recorded a confirmed medium finding: that `assign-role` writing
`{ user_role }` through `auth.admin.updateUserById` replaced `app_metadata` and locked the target
out. That premise is false. In `supabase/auth`, `internal/models/user.go`
`func (u *User) UpdateAppMetaData` loops the update map into the existing `AppMetaData` (deleting a
key only when its value is null), and `internal/api/admin.go` `adminUserUpdate` calls it with
`AdminUserUpdateParams.AppMetaData`. Checked at tag **v2.50.0** (`user.go:189`) and on **master**
(`user.go:246`, `admin.go:364`, read 2026-12-02): both merge top-level keys. So `tenant_id`,
`auth_epoch` and the provider fields survive a role change, and no fix is needed. The speculative
helper and its test were removed and the route restored; `admin/users/[id]/route.ts` was never
changed and uses the same safe write.

## Rejected

- **Invite role escalation.** The route bounds invites to resident/supervisor and the profile
  trigger refuses director+ without a verified factor.
- **Webhook SSRF.** `assertSafeWebhookUrl` rejects loopback/private/CGNAT/metadata/credential URLs
  with DNS resolution and delivery disables redirects; the DNS-rebinding residual is documented.
- **Tenant admin editing the plan catalogue.** The route lists institution_admin, but every write
  goes through RLS with `get_user_role() = 'admin'`, so the database refuses it.
- **A role change wipes the target's tenant and epoch claims.** GoTrue merges top-level
  `app_metadata` keys on the admin update (v2.50.0 `user.go:189`, master `user.go:246`,
  `admin.go:364`), so the partial write keeps `tenant_id`, `auth_epoch` and the provider fields.

## Coverage statement

The admin surface is new to the program's ledgers; loops 1/3/5/7 covered the primitives (session,
RLS, storage, billing), and the ledger names each overlap. Guards, role bounds, secret storage,
invites, webhooks and the platform routes are covered here.

## Residual and gaps

1. `tenant_sso_configs`/SCIM providers are documented stubs; their future implementation needs its
   own audit when a real provider exists.
2. The DNS-rebinding gap in the webhook guard is documented in the module and needs a pinned-IP
   agent to close.
3. The admin UI actions were read in source; no browser-level admin test exists (the HTTP matrix
   covers admin API denials, not the UI).
4. The epoch mirror fix is source-only until the branch deploys; the hosted project still runs the
   old assign-role path.
