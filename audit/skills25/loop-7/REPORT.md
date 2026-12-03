# Security audit report — billing, plans, entitlements and Stripe (SKILLS25 loop 7)

- Target: mahmoudmahdy077/elogbook at `e52413d`, branch `skills25-loop7-billing`.
- Profile: `standard`, scoped to billing, plans, entitlements and Stripe webhooks.
- Coverage: 19 ledger units, all covered; 5 findings — 2 confirmed (1 medium, 1 low), 3 rejected; 0 needs-validation.
- Both confirmed findings are fixed in this PR with failing tests first; the rejections carry the reason they do not hold.

## Confirmed

### 1. A failed Stripe event was never retried, and a retry duplicated the payment (medium)

The webhook writes the `stripe_events` claim before processing. On a thrown handler the claim stayed,
so Stripe's retry with the same event id was answered `200 duplicate` and the subscription or payment
change was lost with no automatic recovery. Opening the retry path exposed the second half: the
`invoice.paid` insert had no uniqueness on `gateway_payment_intent_id`, so a reprocess would insert
the same payment again.
Fix: an unfinished claim is reprocessed, a failed handler releases the claim, and a partial unique
index on `(tenant_id, gateway_payment_intent_id)` makes the payment insert idempotent (23505
ignored).

### 2. An individual account could start a checkout for an institution plan (low)

`create-checkout` looked up the plan by id alone; the billing page filters by `tenant_type`. A
director of an individual tenant could call the function with an institution plan id and be charged
that price, then receive a plan whose features assume the other tenant type.
Fix: the tenant's `tenant_type` is read with the slug and a mismatched plan is 403.

## Rejected

- **Portal `return_url` open redirect.** The URL returns only the director+ caller who created the
  session; no other principal is redirected.
- **Residents can read the tenant's `stripe_customer_id`.** Not a bearer credential: the portal
  function requires director+, reads the customer server-side and ignores any body value.
- **The webhook selects the tenant's secret from the unverified body.** The signature is still
  verified before any write; a forged tenant field fails verification unless the caller holds that
  tenant's secret, and the global fallback needs the platform secret.

## Coverage statement

Prior ledgers covered the payments/subscriptions policies (loop 3) and exports (loop 5), not billing;
this run seeds billing units fresh. The two E1 facts were re-derived from source: payments SELECT is
institution_admin/admin (`20261201000200`), and `subscriptions` stays tenant-readable by design with
resident code selecting status/plan only. Neither was re-opened.

## Residual and gaps

1. The in-process checkout rate limiter is per instance; several edge instances each allow five per
   minute per tenant. A distributed limiter would be stricter, and is not a boundary violation on
   its own.
2. The webhook's plan mapping trusts `subscription_plans.stripe_price_id`; a price configured twice
   would map ambiguously and the handler keeps the current plan (safe, not alerted).
3. No live Stripe test: the webhook logic is covered by unit tests on the decision helpers and by
   source trace, not by a signed-event fixture end to end.
4. The E1 payment read-scope fix is source-only until the E1 stack deploys; the live project still
   has the tenant-wide SELECT policy.
