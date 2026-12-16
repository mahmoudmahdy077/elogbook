-- S5-L5 — plan catalog authority: only active platform operators may mutate
-- the global subscription plan catalog; tenant admins keep read access.
BEGIN;
SELECT plan(11);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES (
  '00000000-0000-0000-0000-0000000e5a01',
  'S5 Plan Tenant',
  's5-plan-tenant',
  'institution',
  'salt-s5-plan'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000e5b01', '00000000-0000-0000-0000-000000000000', 's5-plan-admin@example.com'),
  ('00000000-0000-0000-0000-0000000e5b02', '00000000-0000-0000-0000-000000000000', 's5-plan-operator@example.com'),
  ('00000000-0000-0000-0000-0000000e5b03', '00000000-0000-0000-0000-000000000000', 's5-plan-resident@example.com')
ON CONFLICT (id) DO NOTHING;

-- The MFA trigger requires verified factors before inserting admin profiles.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000e5b01', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000e5b02', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-0000000e5b01',
  '00000000-0000-0000-0000-0000000e5b02',
  '00000000-0000-0000-0000-0000000e5b03'
);
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-0000000e5c01', '00000000-0000-0000-0000-0000000e5a01', '00000000-0000-0000-0000-0000000e5b01', 'admin', 'S5 Tenant Admin', 'active'),
  ('00000000-0000-0000-0000-0000000e5c02', '00000000-0000-0000-0000-0000000e5a01', '00000000-0000-0000-0000-0000000e5b02', 'admin', 'S5 Platform Operator', 'active'),
  ('00000000-0000-0000-0000-0000000e5c03', '00000000-0000-0000-0000-0000000e5a01', '00000000-0000-0000-0000-0000000e5b03', 'resident', 'S5 Resident', 'active');

INSERT INTO platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000e5b02', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

INSERT INTO subscription_plans (id, name, slug, price_monthly, features, tenant_type, is_custom)
VALUES (
  '00000000-0000-0000-0000-0000000e5d01',
  'S5 Plan Fixture',
  's5-plan-fixture',
  10,
  '{}'::jsonb,
  'institution',
  true
) ON CONFLICT (id) DO NOTHING;

-- 1-2. Helper is executable by authenticated only, never anon.
SELECT is(
  has_function_privilege('anon', 'public.is_active_platform_admin()', 'EXECUTE'),
  false,
  'anon cannot execute the platform-operator helper'
);
SELECT is(
  has_function_privilege('authenticated', 'public.is_active_platform_admin()', 'EXECUTE'),
  true,
  'authenticated can execute the platform-operator helper'
);

-- 3-7. A tenant-level admin role confers no authority over the global catalog.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000e5b01","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000e5a01","user_role":"admin"}}';

SELECT is(
  public.is_active_platform_admin(),
  false,
  'tenant admin is not a platform operator'
);
SELECT throws_ok(
  $$INSERT INTO public.subscription_plans (name, slug, price_monthly, features, tenant_type)
    VALUES ('Hijacked', 's5-hijacked', 0, '{}'::jsonb, 'institution')$$,
  '42501',
  NULL,
  'tenant admin cannot insert a global subscription plan'
);
SELECT is(
  (WITH updated AS (
     UPDATE public.subscription_plans SET name = 'Hijacked'
     WHERE id = '00000000-0000-0000-0000-0000000e5d01'
     RETURNING 1
   ) SELECT count(*)::int FROM updated),
  0,
  'tenant admin update changes no global plan rows'
);
SELECT is(
  (WITH deleted AS (
     DELETE FROM public.subscription_plans
     WHERE id = '00000000-0000-0000-0000-0000000e5d01'
     RETURNING 1
   ) SELECT count(*)::int FROM deleted),
  0,
  'tenant admin delete removes no global plan rows'
);
SELECT throws_ok(
  $$INSERT INTO public.custom_plan_features (plan_id, feature_key, feature_value)
    VALUES ('00000000-0000-0000-0000-0000000e5d01', 'hijacked', 'true'::jsonb)$$,
  '42501',
  NULL,
  'tenant admin cannot add global custom plan features'
);

-- 8-11. An active platform operator can manage both tables.
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000e5b02","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000e5a01","user_role":"admin"}}';

SELECT is(
  public.is_active_platform_admin(),
  true,
  'active platform operator passes the helper'
);
SELECT lives_ok(
  $$INSERT INTO public.subscription_plans (name, slug, price_monthly, features, tenant_type)
    VALUES ('Operator Plan', 's5-operator-plan', 25, '{}'::jsonb, 'institution')$$,
  'platform operator can insert a global plan'
);
SELECT is(
  (WITH updated AS (
     UPDATE public.subscription_plans SET name = 'Operator Plan Updated'
     WHERE id = '00000000-0000-0000-0000-0000000e5d01'
     RETURNING 1
   ) SELECT count(*)::int FROM updated),
  1,
  'platform operator can update a global plan'
);
SELECT lives_ok(
  $$INSERT INTO public.custom_plan_features (plan_id, feature_key, feature_value)
    VALUES ('00000000-0000-0000-0000-0000000e5d01', 's5_flag', 'true'::jsonb)$$,
  'platform operator can add a global custom plan feature'
);

ROLLBACK;
