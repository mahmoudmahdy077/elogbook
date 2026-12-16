-- S1-L4: seed the `webhooks` and `scim` feature flags on the Institution
-- Enterprise plan.
--
-- The admin webhooks and SCIM routes already gate on
-- `subscription_plans.features.webhooks === true` and `.scim === true`
-- (Enterprise-only, matching the route comments), but no seeded plan set
-- either flag. That made both integrations unreachable on every plan,
-- including Enterprise. This migration is idempotent and only updates the
-- Enterprise plan row; plan pricing and other flags are untouched.

UPDATE public.subscription_plans
SET features = jsonb_set(
  jsonb_set(
    COALESCE(features, '{}'::jsonb),
    '{webhooks}',
    'true'::jsonb,
    true
  ),
  '{scim}',
  'true'::jsonb,
  true
)
WHERE slug = 'institution-enterprise'
  AND NOT (
    COALESCE(features, '{}'::jsonb) @> '{"webhooks": true, "scim": true}'::jsonb
  );
