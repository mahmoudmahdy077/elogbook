# Architecture — webhooks and integrations (SKILLS25 loop 15)

Source ref: `bacade1` (PR #62 head), branch `skills25-loop15-webhooks-integrations`. Scope: the
Stripe inbound webhook, the tenant webhook registration and outbound delivery path, the URL guard,
the encrypted secret storage and its decrypting view, and the tenant-driven callbacks. Loop 13's
shared edge authentication and cron RPC grants were read only where a webhook path crosses them
(`payment-webhook` uses `_shared/auth` only for CORS helpers, not `authenticate`).

## Principals and boundaries

- **Stripe → payment-webhook**: an unauthenticated HTTP caller whose authenticity is the Stripe
  signature over the raw body, verified with the tenant's (or the global) webhook secret.
- **Tenant admin → webhook registration**: a tenant admin chooses a URL and a signing secret; the
  server stores the secret encrypted and later fetches the URL.
- **App → tenant endpoint**: the dispatcher is the sender; the tenant's receiver verifies the HMAC
  with the shared secret. That signature is the only sender authentication.
- **App → network**: a tenant-supplied URL is a fetch target, the classic SSRF boundary.

## Stack and controls

- `payment-webhook/index.ts` (Deno, public, `jwt_mode: none`): per-tenant Stripe config read with the
  service role, `constructEventAsync` with the raw body, a livemode comparison, a `stripe_events`
  unique claim (`processed` false/true), `decideDelivery` for retries, and failure recording before
  the claim is released. The tenant is resolved from the event metadata before verification only to
  pick the secret; the signature still has to match that tenant's secret.
- `admin/webhooks/route.ts`: `requireTenantAdmin`, plan feature `webhooks`, 64KB body cap, event
  allow-list, URL guard at save, 10-webhook cap, the secret written through `store_tenant_webhook`
  (pgp_sym_encrypt into `secret_enc`), audit rows, service-role reads.
- `lib/webhooks.ts`: service-role list of active webhooks, the URL guard, HMAC-SHA256 over the exact
  body, `redirect: manual`, a 5s timeout, a delivery row and a retry-queue row on failure.
- `lib/webhook-url-guard.ts`: rejects non-http(s), embedded credentials, loopback/private/link-local/
  CGNAT/metadata ranges, IPv4-mapped and NAT64 IPv6, and any hostname whose DNS answers include a
  blocked address. The guard resolves once and `fetch` resolves again (residual rebind window).
- `secret_tenant_webhooks`: decrypting view, role-gated to institution_admin/admin; the 20261028
  broad anon grant reached it and is revoked in this loop.
- `get_tenant_webhook_secret`: new service-role-only decrypting RPC used by the dispatcher.

## Cron and other integration notes

No HTTP cron endpoint exists for webhooks. The retry queue is service-role only and no worker drains
it yet (delivery retries are recorded, not scheduled); this is an operational gap, not a boundary
violation. The manifest's `dispatch-webhook` entry has no function directory and no caller; the Next
helper is the delivery path.

## Coverage limits

No local Supabase stack was available for the SQL suite; it ran in CI (db-tests). The receiver-side
verification and a real DNS rebinding were not exercised against a third-party endpoint; F3 is
needs-validation and the forged-delivery impact is reasoned from the constant signing input.
