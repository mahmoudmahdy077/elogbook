-- SKILLS25 loop 7 — one payment row per gateway payment intent.
--
-- The `invoice.paid` handler inserts a payments row from the invoice. Stripe
-- retries a failed delivery with the same event id, but a reprocess after a
-- crash would insert the same payment again: gateway_payment_intent_id has no
-- uniqueness. The unique index makes the insert idempotent; NULL intents
-- (manual/comp rows) stay unconstrained.
BEGIN;
SELECT plan(4);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000005a001', 'S5 Billing', 's5-billing', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO payments (id, tenant_id, amount, currency, status, gateway_payment_intent_id)
VALUES ('00000000-0000-0000-0000-00000005b001', '00000000-0000-0000-0000-00000005a001', 25.00, 'usd', 'completed', 'pi_s5_001')
ON CONFLICT (id) DO NOTHING;

-- The same intent in the same tenant is refused.
SELECT throws_ok($$
  INSERT INTO public.payments (tenant_id, amount, currency, status, gateway_payment_intent_id)
  VALUES ('00000000-0000-0000-0000-00000005a001', 25.00, 'usd', 'completed', 'pi_s5_001')
$$, '23505', NULL, 'a gateway payment intent is unique per tenant');

-- A manual row without an intent id is still allowed, twice.
SELECT lives_ok($$
  INSERT INTO public.payments (tenant_id, amount, currency, status)
  VALUES ('00000000-0000-0000-0000-00000005a001', 10.00, 'usd', 'completed')
$$, 'a payment without a gateway intent is allowed');
SELECT lives_ok($$
  INSERT INTO public.payments (tenant_id, amount, currency, status)
  VALUES ('00000000-0000-0000-0000-00000005a001', 10.00, 'usd', 'completed')
$$, 'a second payment without a gateway intent is allowed');

-- The same intent in another tenant is a different payment.
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000005a002', 'S5 Billing B', 's5-billing-b', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;
SELECT lives_ok($$
  INSERT INTO public.payments (tenant_id, amount, currency, status, gateway_payment_intent_id)
  VALUES ('00000000-0000-0000-0000-00000005a002', 25.00, 'usd', 'completed', 'pi_s5_001')
$$, 'the same intent in another tenant is independent');

ROLLBACK;
