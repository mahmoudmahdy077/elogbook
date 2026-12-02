# Architecture — elogbook admin and platform routes (SKILLS25 loop 9)

Source ref: `eca2c24` (PR #55 head), branch `skills25-loop9-admin-platform`. Scope: every
`/api/[tenant]/admin/**` route, the `/platform/**` pages and APIs, the guards behind them, the
`tenant_webhooks`, `tenant_sso_configs`, `scim_tokens` and `platform_admins` tables and their secret
RPCs, and the admin UI actions that reach them.

## Product and principals

A multi-tenant residency logbook. Two administration layers exist and must not be confused: a
**tenant admin** (institution_admin, plus director for some read/config surfaces) who manages their
own institution, and a **platform operator** whose authority comes only from the `platform_admins`
registry. Lower-trust principals: a resident/supervisor with no admin role, a tenant admin of
another tenant, and a platform-role label on a profile (which confers nothing by itself).

## Stack and deployment

Next route handlers run with the caller's session; `requireTenantAdmin` and `requirePlatformAdmin`
are the shared guards. Platform reads of registry/secret tables use a service-role client because
RLS denies direct reads; secret writes go through SECURITY DEFINER RPCs (`store_sso_config`,
`store_tenant_webhook`, `store_payment_gateway_secret`, `store_ai_config`) that encrypt with the
key from `app.encryption_key`. The admin UI calls the same routes from client components.

## Controls and entry surfaces

- **requireTenantAdmin**: session, active profile status, auth-epoch match, tenant-slug match, active
  tenant status, then the allowed role list. Fails closed at each step.
- **requirePlatformAdmin**: session, active profile, epoch, an active `platform_admins` row read with
  the service role, a verified factor and AAL2 (DISABLE_MFA only outside production). A tenant
  `admin` profile label does not pass it.
- **Role assignment**: the target is filtered by the caller's `tenant_id`, `admin` may only be
  assigned by a platform admin, a last-institution-admin guard protects the tenant, and the change
  is audited. The `app_metadata: { user_role }` write is safe: GoTrue's admin update merges
  top-level keys into the existing metadata (`internal/models/user.go UpdateAppMetaData`; checked at
  v2.50.0 and master), so `tenant_id`, `auth_epoch` and the provider fields survive.
- **Invites**: resident/supervisor only (director+ is promoted after MFA enrolment), tenant from the
  profile, the row is rolled back if the mail fails, and the invite is audited with the new user id.
- **Secrets**: SSO client secret, webhook secret, gateway secret and AI key are encrypted at rest;
  the decrypting views are role- and tenant-filtered with `get_tenant_id()`.
- **Webhooks**: feature-gated to the plan, events allow-listed, URL checked by
  `assertSafeWebhookUrl` (scheme, credentials, blocked hostnames, DNS-resolved private/loopback/
  metadata ranges), redirects disabled at delivery.
- **Platform**: site pages publish through a service-role RPC with a compare-and-set pointer; tenant
  status changes and lost-factor resets are platform-only and audited; platform mobile config is
  operator-only.
- **Overlaps**: loops 1/3/5/7 audited the auth, RLS, storage and billing primitives; this loop audits
  the admin path into them (the guards, the tenant binding and the role bounds) and names the
  overlap in the ledger rather than re-deriving the primitive.

## Source-to-sink paths

1. **Tenant admin → admin route → service-role write.** The guard and the explicit tenant filters are
   the control; RLS is bypassed on these paths by design.
2. **Tenant admin → secret RPC → encrypted column → role-gated view.** The tenant comes from
   `get_tenant_id()`, never the body.
3. **Platform operator → platform route → RPC/registry.** Authority is the registry row plus AAL2.
4. **Member role change → profiles trigger → app_metadata mirror → next token.** The partial admin
   write merges into the mirror rather than replacing it (GoTrue source checked), so the claims hold.

## Prior coverage

Loops 1, 3, 5 and 7 covered auth/session, tenant RLS, storage/exports and billing. This run seeds
admin-surface units fresh; the primitives are referenced, not re-audited. No compatible prior ledger
holds these routes.

## Companion selection

`DATA-ISOLATION-AND-LIFECYCLE.md` (Core discipline, Universal moves, Validation rules) for the
tenant boundary on every admin write and the secret tables. `CLOUD-AND-DEPLOYMENT.md` excluded:
hosted IAM is provider-side. `WEB-PROTOCOL-AND-AUTH.md` excluded: session hardening is loop 1.
