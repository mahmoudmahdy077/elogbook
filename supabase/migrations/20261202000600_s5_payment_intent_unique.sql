-- ============================================================================
-- SKILLS25 loop 7 — one payments row per Stripe payment intent.
--
-- `invoice.paid` inserts a payments row from the invoice. The webhook now
-- releases a failed event so Stripe's retry reprocesses it; without a
-- uniqueness rule the retry inserted the same payment again. A partial unique
-- index makes that insert idempotent, per tenant. Rows without an intent
-- (manual or comped) stay unconstrained.
--
-- Down: DROP INDEX IF EXISTS public.uniq_payments_tenant_intent;
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments_tenant_intent
  ON public.payments (tenant_id, gateway_payment_intent_id)
  WHERE gateway_payment_intent_id IS NOT NULL;

COMMENT ON INDEX public.uniq_payments_tenant_intent IS
  'SKILLS25 loop 7: a Stripe payment intent appears once per tenant, so a reprocessed invoice is idempotent.';
