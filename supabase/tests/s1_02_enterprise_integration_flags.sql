-- s1_02 — Enterprise integration plan flags (S1-L4).
--
-- The admin webhooks and SCIM routes gate on features.webhooks / features.scim.
-- The seeded Institution Enterprise plan must carry both flags so those
-- integrations are reachable; Free and lower plans stay without them.
BEGIN;
SELECT plan(4);

SELECT is(
  (SELECT features->>'webhooks' FROM public.subscription_plans WHERE slug = 'institution-enterprise'),
  'true',
  'Institution Enterprise plan enables webhooks'
);
SELECT is(
  (SELECT features->>'scim' FROM public.subscription_plans WHERE slug = 'institution-enterprise'),
  'true',
  'Institution Enterprise plan enables SCIM'
);
SELECT isnt(
  (SELECT features->'webhooks' FROM public.subscription_plans WHERE slug = 'institution-basic'),
  'true'::jsonb,
  'Institution Basic plan does not enable webhooks'
);
SELECT isnt(
  (SELECT features->'scim' FROM public.subscription_plans WHERE slug = 'institution-pro'),
  'true'::jsonb,
  'Institution Pro plan does not enable SCIM'
);

ROLLBACK;
