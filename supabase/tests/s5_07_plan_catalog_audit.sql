-- S5-L12 — plan catalogue mutations write platform_audit_logs transactionally.
-- Only active platform operators may execute the RPCs; create/update/delete
-- validate input, preserve plan invariants, and record before/after snapshots.
BEGIN;
SELECT plan(19);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES (
  '00000000-0000-0000-0000-0000000f5a01',
  'S5 Plan Audit Tenant',
  's5-plan-audit-tenant',
  'institution',
  'salt-s5-plan-audit'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f5b01', '00000000-0000-0000-0000-000000000000', 's5-plan-audit-admin@example.com'),
  ('00000000-0000-0000-0000-0000000f5b02', '00000000-0000-0000-0000-000000000000', 's5-plan-audit-operator@example.com'),
  ('00000000-0000-0000-0000-0000000f5b03', '00000000-0000-0000-0000-000000000000', 's5-plan-audit-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f5b02', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

DELETE FROM public.platform_audit_logs
WHERE actor_user_id IN (
  '00000000-0000-0000-0000-0000000f5b01',
  '00000000-0000-0000-0000-0000000f5b02',
  '00000000-0000-0000-0000-0000000f5b03'
);

INSERT INTO public.subscription_plans (id, name, slug, price_monthly, features, tenant_type, is_custom)
VALUES (
  '00000000-0000-0000-0000-0000000f5d01',
  'S5 Default Plan',
  's5-default-plan',
  0,
  '{}'::jsonb,
  'institution',
  false
) ON CONFLICT (id) DO NOTHING;

-- 1-4. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.platform_save_subscription_plan(uuid,text,text,numeric,jsonb,text,integer,jsonb,text)', 'EXECUTE'),
  false,
  'anon cannot execute platform_save_subscription_plan'
);
SELECT is(
  has_function_privilege('authenticated', 'public.platform_save_subscription_plan(uuid,text,text,numeric,jsonb,text,integer,jsonb,text)', 'EXECUTE'),
  true,
  'authenticated can execute platform_save_subscription_plan'
);
SELECT is(
  has_function_privilege('anon', 'public.platform_delete_subscription_plan(uuid)', 'EXECUTE'),
  false,
  'anon cannot execute platform_delete_subscription_plan'
);
SELECT is(
  has_function_privilege('authenticated', 'public.platform_delete_subscription_plan(uuid)', 'EXECUTE'),
  true,
  'authenticated can execute platform_delete_subscription_plan'
);

-- 5. A signed-in non-operator is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b03","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_save_subscription_plan(NULL, 'Hijack', 's5-hijack', 1, '{}'::jsonb, 'institution', NULL, NULL, NULL)$$,
  '42501',
  NULL,
  'non-operator cannot save a global subscription plan'
);

-- 6-9. Active operator creates a plan with a custom feature; audit row is written.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b02","role":"authenticated"}';
SELECT is(
  (public.platform_save_subscription_plan(
    NULL, '  S5 Audited Plan  ', 's5-audited-plan', 49.5, '{"sso":true}'::jsonb,
    'institution', 250, '[{"key":"sso","value":true}]'::jsonb, 'price_test_123'
  ) ->> 'slug'),
  's5-audited-plan',
  'active operator creates a plan through the RPC'
);

RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.subscription_plans
   WHERE slug = 's5-audited-plan' AND is_custom = true AND created_by = '00000000-0000-0000-0000-0000000f5b02'),
  1,
  'created plan is custom and records the operator as creator'
);
SELECT is(
  (SELECT count(*)::int FROM public.custom_plan_features cpf
   JOIN public.subscription_plans sp ON sp.id = cpf.plan_id
   WHERE sp.slug = 's5-audited-plan' AND cpf.feature_key = 'sso'),
  1,
  'custom feature written in the same call'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'subscription_plan_create'
     AND resource_type = 'subscription_plan'
     AND actor_user_id = '00000000-0000-0000-0000-0000000f5b02'
     AND before_state IS NULL
     AND after_state->'plan'->>'slug' = 's5-audited-plan'
     AND after_state->'custom_features'->0->>'feature_key' = 'sso'),
  1,
  'create writes one platform audit row with the after snapshot'
);

-- 10-12. Update replaces custom features and records before/after snapshots.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b02","role":"authenticated"}';
SELECT is(
  (public.platform_save_subscription_plan(
    (SELECT id FROM public.subscription_plans WHERE slug = 's5-audited-plan'),
    'S5 Audited Plan v2', 's5-audited-plan', 59, '{"sso":false}'::jsonb,
    'institution', 300, '[{"key":"scim","value":true}]'::jsonb, NULL
  ) ->> 'name'),
  'S5 Audited Plan v2',
  'active operator updates the plan through the RPC'
);

RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'subscription_plan_update'
     AND before_state->'plan'->>'name' = 'S5 Audited Plan'
     AND before_state->'custom_features'->0->>'feature_key' = 'sso'
     AND after_state->'plan'->>'name' = 'S5 Audited Plan v2'
     AND after_state->'custom_features'->0->>'feature_key' = 'scim'),
  1,
  'update writes one audit row with before and after snapshots'
);
SELECT is(
  (SELECT count(*)::int FROM public.custom_plan_features cpf
   JOIN public.subscription_plans sp ON sp.id = cpf.plan_id
   WHERE sp.slug = 's5-audited-plan' AND cpf.feature_key = 'scim'),
  1,
  'custom features are replaced on update'
);

-- 13-16. Delete guards: non-operator refused, default plan refused, active
-- subscription refused, custom plan deleted with audit snapshot.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b03","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_delete_subscription_plan('00000000-0000-0000-0000-0000000f5d01')$$,
  '42501',
  NULL,
  'non-operator cannot delete a plan'
);

SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_delete_subscription_plan('00000000-0000-0000-0000-0000000f5d01')$$,
  '22023',
  'Cannot delete default plans',
  'default plans cannot be deleted'
);

RESET ROLE;
INSERT INTO public.subscriptions (id, tenant_id, plan_id, status)
SELECT '00000000-0000-0000-0000-0000000f5e01', '00000000-0000-0000-0000-0000000f5a01', id, 'active'
FROM public.subscription_plans WHERE slug = 's5-audited-plan'
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_delete_subscription_plan((SELECT id FROM public.subscription_plans WHERE slug = 's5-audited-plan'))$$,
  '22023',
  NULL,
  'plan with an active subscription cannot be deleted'
);

RESET ROLE;
UPDATE public.subscriptions SET status = 'canceled'
WHERE id = '00000000-0000-0000-0000-0000000f5e01';
DELETE FROM public.subscriptions WHERE id = '00000000-0000-0000-0000-0000000f5e01';

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5b02","role":"authenticated"}';
SELECT is(
  (public.platform_delete_subscription_plan(
    (SELECT id FROM public.subscription_plans WHERE slug = 's5-audited-plan')
  ) ->> 'success'),
  'true',
  'active operator deletes a custom plan without active subscriptions'
);

RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'subscription_plan_delete'
     AND before_state->'plan'->>'slug' = 's5-audited-plan'
     AND after_state IS NULL),
  1,
  'delete writes one platform audit row with the before snapshot'
);
SELECT is(
  (SELECT count(*)::int FROM public.subscription_plans WHERE slug = 's5-audited-plan'),
  0,
  'deleted plan is gone'
);

-- 17. Update of a missing plan is reported as not found.
SELECT throws_ok(
  $$SELECT public.platform_save_subscription_plan('00000000-0000-0000-0000-0000000fffff', 'Ghost', 'ghost-plan', 1, '{}'::jsonb, 'institution', NULL, NULL, NULL)$$,
  'P0002',
  'Plan not found',
  'update of a missing plan raises not found'
);

ROLLBACK;
