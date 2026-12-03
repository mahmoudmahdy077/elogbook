-- core_04 — institution control: invites, roles, deactivation, templates,
-- rotations and reports.
--
-- CORE loop 4. The application fixes are covered by the web tests; this file
-- pins the database boundaries the admin flow depends on: an invite lands in
-- the right tenant with the right role, a role/status change bumps the auth
-- epoch, templates are admin-write and tenant-read, a resident cannot write a
-- rotation, and the reports RPC reflects the tenant's cases without crossing
-- into another tenant.
BEGIN;
SELECT plan(13);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000f001', 'Core Inst A', 'core-inst-a', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000f002', 'Core Inst B', 'core-inst-b', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-000000000000', 'core4-admin@example.com'),
  ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-000000000000', 'core4-director@example.com'),
  ('00000000-0000-0000-0000-00000000f103', '00000000-0000-0000-0000-000000000000', 'core4-resident@example.com'),
  ('00000000-0000-0000-0000-00000000f104', '00000000-0000-0000-0000-000000000000', 'core4-resident-b@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000f101','00000000-0000-0000-0000-00000000f102',
  '00000000-0000-0000-0000-00000000f103','00000000-0000-0000-0000-00000000f104',
  '00000000-0000-0000-0000-00000000f105','00000000-0000-0000-0000-00000000f106');
DELETE FROM tenant_invites WHERE email IN ('core4-invite-res@example.com','core4-invite-sup@example.com');

-- A director/institution admin profile requires a verified factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-00000000f101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-00000000f102', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f101', 'institution_admin', 'Core Admin', 'active'),
  ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f102', 'director', 'Core Director', 'active'),
  ('00000000-0000-0000-0000-00000000f203', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f103', 'resident', 'Core Resident', 'active'),
  ('00000000-0000-0000-0000-00000000f204', '00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000f104', 'resident', 'Core Resident B', 'active');

INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-000000000001', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000f001', 'surgery', 'Core A Template', '[]'),
  ('00000000-0000-0000-0000-00000000f302', '00000000-0000-0000-0000-00000000f002', 'surgery', 'Core B Template', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO rotations (id, tenant_id, resident_id, title, start_date, end_date) VALUES
  ('00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f203', 'Core A rotation', '2026-12-01', '2026-12-31')
ON CONFLICT (id) DO NOTHING;

-- An approved case in tenant A for the reports assertion.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"director"}}';
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f203', '00000000-0000-0000-0000-00000000f301', '2026-12-01', 'approved', true)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Invites: accepted into the inviting tenant with the invited role.
-- ---------------------------------------------------------------------------
INSERT INTO tenant_invites (tenant_id, email, role, status, expires_at) VALUES
  ('00000000-0000-0000-0000-00000000f001', 'core4-invite-res@example.com', 'resident', 'pending', now() + interval '7 days'),
  ('00000000-0000-0000-0000-00000000f001', 'core4-invite-sup@example.com', 'supervisor', 'pending', now() + interval '7 days');

-- The invited auth users must be created after their invite rows exist, so
-- handle_new_user binds them to the inviting tenant.
INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000f105','00000000-0000-0000-0000-000000000000','core4-invite-res@example.com'),
  ('00000000-0000-0000-0000-00000000f106','00000000-0000-0000-0000-000000000000','core4-invite-sup@example.com')
ON CONFLICT (id) DO NOTHING;

SELECT is(
  (SELECT tenant_id::text || ':' || role FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000f105'),
  '00000000-0000-0000-0000-00000000f001:resident',
  'an invited resident lands in the inviting tenant with the resident role'
);

SELECT is(
  (SELECT tenant_id::text || ':' || role FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000f106'),
  '00000000-0000-0000-0000-00000000f001:supervisor',
  'an invited supervisor lands in the inviting tenant with the supervisor role'
);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f105","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"resident"}}';
SELECT is(public.accept_tenant_invite(), 'accepted', 'the invited resident can accept the invite');
RESET ROLE;

SELECT is(
  (SELECT status FROM public.tenant_invites WHERE email = 'core4-invite-res@example.com'),
  'accepted',
  'acceptance records the invite as accepted'
);

-- ---------------------------------------------------------------------------
-- Role change and deactivation bump the auth epoch.
--
-- Clear the JWT claims first: with an identity present the role-change trigger
-- requires institution_admin/admin, and these fixture updates are the system
-- path (auth.uid() IS NULL), like a service-role admin update.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '';
SELECT is((SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000f203'), 0,
  'the resident starts at auth_epoch 0');
UPDATE public.profiles SET role = 'supervisor' WHERE id = '00000000-0000-0000-0000-00000000f203';
SELECT is((SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000f203'), 1,
  'a role change bumps the auth epoch so old tokens stop working');
UPDATE public.profiles SET status = 'deactivated' WHERE id = '00000000-0000-0000-0000-00000000f203';
SELECT is((SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000f203'), 2,
  'deactivation bumps the auth epoch');

-- ---------------------------------------------------------------------------
-- Templates: admin write, tenant read.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"institution_admin"}}';
SELECT lives_ok($$
  INSERT INTO public.case_templates (tenant_id, specialty, name, fields)
  VALUES ('00000000-0000-0000-0000-00000000f001', 'surgery', 'Core Admin Template', '[]')
$$, 'an institution admin can create a template in their tenant');

SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f104","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f002","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.case_templates (tenant_id, specialty, name, fields)
  VALUES ('00000000-0000-0000-0000-00000000f001', 'surgery', 'Core Planted Template', '[]')
$$, '42501', NULL, 'a resident cannot create a template');

SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"director"}}';
SELECT is((SELECT count(*) FROM public.case_templates WHERE id = '00000000-0000-0000-0000-00000000f302'), 0::bigint,
  'a director of tenant A cannot read tenant B''s template');

-- ---------------------------------------------------------------------------
-- Rotations: a resident cannot create one.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f104","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f002","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.rotations (tenant_id, resident_id, title, start_date, end_date)
  VALUES ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000f204', 'Planted rotation', '2026-12-05', '2026-12-06')
$$, '42501', NULL, 'a resident cannot create a rotation');

-- ---------------------------------------------------------------------------
-- Reports reflect the tenant's cases and refuse a foreign tenant.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f104","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f002","user_role":"resident"}}';
SELECT throws_ok($$
  SELECT public.get_report_counts('00000000-0000-0000-0000-00000000f001', '', '')
$$, '42501', NULL, 'the reports RPC refuses another tenant''s data');

SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"director"}}';
SELECT is(
  (public.get_report_counts('00000000-0000-0000-0000-00000000f001', '', '') -> 'status_counts' ->> 'approved')::int,
  1,
  'the reports RPC reflects the tenant''s approved case'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
