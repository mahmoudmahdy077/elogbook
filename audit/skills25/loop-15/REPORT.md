# Webhooks and integrations — security audit report (SKILLS25 loop 15)

Target: `mahmoudmahdy077/elogbook` at `bacade1`, branch `skills25-loop15-webhooks-integrations`.
Scoped standard profile. 13 coverage units; both validators exit 0.

## Result

| Verdict | Count | Items |
| --- | --- | --- |
| confirmed | 2 | placeholder webhook signing secret (medium); anon grant on the secret view (low) |
| needs_validation | 1 | DNS rebinding window in the URL guard |
| rejected | 3 | Stripe tenant oracle, failed-event claim deletion, cross-tenant secret selection |

## Confirmed

### F1 — deliveries sign with the constant placeholder 'encrypted' (medium)

`store_tenant_webhook` puts the real secret in `secret_enc` and the literal `'encrypted'` in the
plaintext column. The dispatcher read the plaintext column, so every tenant's HMAC input was the same
constant. A receiver cannot verify a genuine delivery, and anyone can forge one to a tenant endpoint.

Fixed: a service-role-only `get_tenant_webhook_secret` decrypts `secret_enc`, the dispatcher signs
with its result, and a read failure skips the delivery.

- Red (web): `webhooks.test.ts > signs with the decrypted secret...` failed — `get_tenant_webhook_secret`
  was not called; 1 failed / 595 passed.
- Red (DB, test head `5bd2b9c`): `ERROR: function public.get_tenant_webhook_secret(unknown) does not
  exist`; `Failed test 1: "anon holds no SELECT on the decrypting webhook view"`.
- Green: the web file 11/11; `p3_07_webhook_secret_scope.sql` 5/5 on the fixed head.

### F2 — anon holds SELECT on the decrypting view (low)

The 20261028 restore granted ALL on all tables/views to anon, including `secret_tenant_webhooks`.
The view's role predicate currently returns no rows to anon, but the grant is unnecessary.
`REVOKE ALL ... FROM anon` ships with F1; the pgTAP privilege assertion flips from true to false.

## Needs validation

**F3 — DNS rebinding between the guard and fetch.** `assertSafeWebhookUrl` resolves and validates,
then `fetch` resolves again; a short-TTL name can answer public then private. The direct ranges and
redirects are covered; the TOCTOU needs a pinned-IP dispatcher or a network-isolated worker, and no
such dispatcher is in the dependency set. Validation: a rebinding resolver plus an internal beacon.

## Rejected

- **Stripe tenant oracle.** The 400/401 difference reveals whether a tenant id has an active gateway
  config; ids are UUIDs and no secret or record is disclosed.
- **Failed-event claim deletion.** The handler records `status='failed'` then deletes the claim so
  Stripe's retry is processed; deliberate for idempotency. It loses the ops record (residual), not a
  security boundary.
- **Cross-tenant secret selection.** The unverified body picks whose secret must verify; a body
  naming tenant B still requires B's secret, so no cross-tenant acceptance.

## What held

- Stripe signature verification uses the raw body and the per-tenant secret; the timestamp tolerance
  and the unique `stripe_events` claim stop replay; livemode is compared to the configured mode.
- Registration is admin-only and plan-gated, the event list is allow-listed, the body is capped, the
  URL is guarded at save and again at delivery, redirects are manual, the timeout is 5s, and the
  secret is encrypted at rest.
- The delivery and retry tables are service-role-scoped; the decrypting view is role-gated.

## Residual risk (three weakest points)

1. The dispatcher still resolves DNS twice (F3); closing it needs a pinned-IP agent.
2. A failed Stripe event's reason is deleted with the claim; add a separate failure table if ops
   needs the history.
3. Nothing drains `webhook_retry_queue` yet; failed deliveries are recorded but not retried, so a
   transient receiver outage is visible but not healed.

## Next input

Loop 16 per the SKILLS25 table. For this surface: a pinned-IP dispatcher and a retry worker; a
failure audit table; consider revoking anon from the other secret views granted by 20261028.
