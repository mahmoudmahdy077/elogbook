# Security audit report — admin and platform routes (SKILLS25 loop 9)

- Target: mahmoudmahdy077/elogbook at `eca2c24`, branch `skills25-loop9-admin-platform`.
- Coverage: 18 ledger units, all covered; 4 findings — 1 confirmed (medium), 3 rejected; 0 needs-validation.
- The confirmed finding is fixed in this PR with a failing unit test first; the three rejections carry their reason.

## Confirmed

### Promoting a member wiped their tenant and revocation claims (medium)

`assign-role` updated `profiles.role` (the epoch trigger mirrors `auth_epoch`), then called
`auth.admin.updateUserById` with `app_metadata: { user_role }`. GoTrue replaces `app_metadata`, so
the target lost `tenant_id`, `auth_epoch` and the provider fields. On their next token,
`get_tenant_id()` returns NULL (RLS empties), edge functions refuse the tenant, and the epoch
comparison (0 against ≥1) rejects the session: a role change locked the member out.
Fix: read the target's current `app_metadata` and merge the one changed key
(`apps/web/lib/app-metadata.ts`), with a unit test that fails against the patch-only behaviour.

## Rejected

- **Invite role escalation.** The route bounds invites to resident/supervisor and the profile
  trigger refuses director+ without a verified factor.
- **Webhook SSRF.** `assertSafeWebhookUrl` rejects loopback/private/CGNAT/metadata/credential URLs
  with DNS resolution and delivery disables redirects; the DNS-rebinding residual is documented.
- **Tenant admin editing the plan catalogue.** The route lists institution_admin, but every write
  goes through RLS with `get_user_role() = 'admin'`, so the database refuses it.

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
