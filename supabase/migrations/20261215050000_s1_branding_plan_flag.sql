-- S1-L2: seed the `custom_branding` feature flag on the Institution Enterprise plan.
--
-- The branding API and admin white-label page now enforce the plan gate
-- `subscription_plans.features.custom_branding === true`, matching the UI
-- which already advertised Custom Branding as an Enterprise feature. The
-- original seed plan never carried the flag, so add it idempotently.
-- Reversible: removing the key restores the prior row shape.

UPDATE public.subscription_plans
SET features = jsonb_set(COALESCE(features, '{}'::jsonb), '{custom_branding}', 'true'::jsonb, true)
WHERE slug = 'institution-enterprise'
  AND NOT (COALESCE(features, '{}'::jsonb) @> '{"custom_branding": true}'::jsonb);
