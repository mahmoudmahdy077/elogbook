-- E1-L2/H4: residents cannot read payment history; institution_admin can; subscriptions stay readable.
BEGIN;
SELECT plan(3);
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-000000009001','Pay Tenant','pay-scope','institution',encode(gen_random_bytes(32),'hex'))
ON CONFLICT (id) DO NOTHING;
INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000009101','00000000-0000-0000-0000-000000000000','pay-r@example.com'),
  ('00000000-0000-0000-0000-000000009102','00000000-0000-0000-0000-000000000000','pay-ia@example.com')
ON CONFLICT (id) DO NOTHING;
DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-000000009101','00000000-0000-0000-0000-000000009102');
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES (gen_random_uuid(),'00000000-0000-0000-0000-000000009102','pgtap','totp','verified',NOW(),NOW(),encode(gen_random_bytes(16),'hex'))
ON CONFLICT DO NOTHING;
INSERT INTO profiles (id, tenant_id, user_id, role, full_name) VALUES
  ('00000000-0000-0000-0000-000000009201','00000000-0000-0000-0000-000000009001','00000000-0000-0000-0000-000000009101','resident','Pay R'),
  ('00000000-0000-0000-0000-000000009202','00000000-0000-0000-0000-000000009001','00000000-0000-0000-0000-000000009102','institution_admin','Pay IA');
INSERT INTO subscription_plans (id, name, slug, price_monthly, tenant_type)
VALUES ('00000000-0000-0000-0000-000000009301','Pay Plan','pay-plan',10,'institution')
ON CONFLICT (id) DO NOTHING;
INSERT INTO subscriptions (id, tenant_id, plan_id, status)
VALUES ('00000000-0000-0000-0000-000000009401','00000000-0000-0000-0000-000000009001','00000000-0000-0000-0000-000000009301','active')
ON CONFLICT (id) DO NOTHING;
INSERT INTO payments (id, tenant_id, amount, currency, status)
VALUES ('00000000-0000-0000-0000-000000009501','00000000-0000-0000-0000-000000009001',99,'USD','completed')
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000009101","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000009001","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM public.payments), 0::bigint, 'resident cannot read payment history');
SELECT is((SELECT count(*) FROM public.subscriptions), 1::bigint, 'resident still reads subscription plan status');

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000009102","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000009001","user_role":"institution_admin"}}';
SELECT is((SELECT count(*) FROM public.payments), 1::bigint, 'institution_admin reads tenant payment history');
ROLLBACK;
