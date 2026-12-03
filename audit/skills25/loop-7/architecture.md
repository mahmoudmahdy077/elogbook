# Architecture — elogbook billing, plans, entitlements and Stripe (SKILLS25 loop 7)

Source ref: `e52413d` (PR #53 head), branch `skills25-loop7-billing`. Scope: subscription and plan
read paths and their UI guards, payments and invoices, entitlement checks, the Stripe checkout,
portal and webhook functions, signature/replay handling, price→plan mapping and the tenant boundary
on each. Profile `standard`, scoped.

## Product and principals

A multi-tenant residency logbook sold per institution or per individual. Stripe hosts the gateway;
each tenant may store its own Stripe secret and webhook secret, encrypted in
`payment_gateway_config`, with a platform-default config under the all-zero tenant. Lower-trust
principals: a resident (no billing), a supervisor (approvals, no billing), a director or
institution admin (buys and manages the plan), a platform admin (plans table), and Stripe itself
(events, authenticated by signature).

## Stack and deployment

Next.js route handlers (`apps/web/app/api/[tenant]/billing`, `admin/plans`, `admin/subscription`) run
with the caller's session; the billing page is a server component. Four Deno edge functions do the
gateway work: `create-checkout`, `create-portal-session`, `list-invoices`, `payment-webhook`. The
webhook has no user session: it resolves the tenant from the event, decrypts that tenant's webhook
secret with the service role, verifies the signature, and then applies the event with service-role
writes because `stripe_events` and `payments` are not client-writable.

## Controls and entry surfaces

- **Checkout** (`create-checkout`): director+ from the JWT `app_metadata`; five-per-minute per
  tenant in-process limiter; the plan row supplies `stripe_price_id`; the session metadata carries
  the caller's tenant id and the plan id; the success/cancel URLs are the tenant's billing page.
- **Portal** (`create-portal-session`): director+; the customer id is read from the tenant's active
  subscription with the user client; `return_url` is caller-chosen (only that caller sees it).
- **Invoices**: the route is admin-only, tenant-slug checked and epoch checked; the edge function
  requires the requested customer to equal the subscription's `stripe_customer_id`.
- **Webhook** (`payment-webhook`): tenant from the body metadata selects the secret; the body is
  verified with `constructEventAsync`; `livemode` must match the config mode; a claim row in
  `stripe_events` (unique `stripe_event_id`) provides replay protection; handlers map checkout
  sessions, subscription updates (price → plan), cancellations and invoices.
- **Entitlements**: the case cap is a BEFORE INSERT trigger (`check_case_quota`); AI insights
  refuses without `features.ai`; the admin SSO, AI-config and webhook routes check their flags; the
  resident UI additionally hides actions through `SubscriptionStatusProvider`, but every gate above
  is server-side.
- **Read scope**: `payments` is institution_admin/admin (E1), `subscriptions` is tenant-readable by
  design (plan status only in resident code), `subscription_plans` is public read.

## Source-to-sink paths

1. **Director → checkout function → Stripe → webhook → subscriptions.** The tenant is fixed by the
   JWT, the price by the plan row, and the webhook event by signature plus the tenant's secret.
2. **Stripe → webhook → payments / subscriptions / stripe_events.** Idempotency rests on the claim
   row and, for payments, on the gateway intent.
3. **Admin → invoices route → edge function → Stripe.** The customer id never comes from the body.

## Prior coverage

Loop 3's ledger covered the payments/subscriptions policies (E1's read-scope fix) and found no
tenant hole; loop 5 covered exports, not billing. This run seeds billing units fresh
(`prior_status: none`) and carries the two E1 facts as verified units.

## Companion selection

`DATA-ISOLATION-AND-LIFECYCLE.md` (Core discipline, Universal moves, Validation rules) for payments,
invoices and the customer-binding paths. `CLOUD-AND-DEPLOYMENT.md` excluded: Stripe's dashboard and
API behaviour are provider-side; the repository controls are the functions and RLS.
`WEB-PROTOCOL-AND-AUTH.md` excluded: session hardening is loop 1.
