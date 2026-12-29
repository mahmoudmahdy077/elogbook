-- S1-L33 — role assignment updates the profile and writes the assign_role
-- audit row atomically. Only active institution_admin/admin actors of an
-- active tenant may execute the RPC; the admin-destination and last
-- institution-admin guards hold under a tenant lock, and an audit failure
-- rolls the role change back.
BEGIN;
SELECT plan(28);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000133101', '00000000-0000-0000-0000-000000000000', 's1-l33-admin@example.com'),
  ('00000000-0000-0000-0000-000000133102', '00000000-0000-0000-0000-000000000000', 's1-l33-resident@example.com'),
  ('00000000-0000-0000-0000-000000133103', '00000000-0000-0000-0000-000000000000', 's1-l33-director@example.com'),
  ('00000000-0000-0000-0000-000000133104', '00000000-0000-0000-0000-000000000000', 's1-l33-platform-admin@example.com'),
  ('00000000-0000-0000-0000-000000133105', '00000000-0000-0000-0000-000000000000', 's1-l33-suspended-admin@example.com'),
  ('00000000-0000-0000-0000-000000133106', '00000000-0000-0000-0000-000000000000', 's1-l33-suspended-resident@example.com')
ON CONFLICT (id) DO NOTHING;

-- High-privilege roles require an enrolled MFA factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000133101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000133103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000133104', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000133105', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-000000133001', 'S1 L33 Hospital', 's1-l33-hospital', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000133002', 'S1 L33 Suspended', 's1-l33-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'suspended')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000133101',
  '00000000-0000-0000-0000-000000133102',
  '00000000-0000-0000-0000-000000133103',
  '00000000-0000-0000-0000-000000133104',
  '00000000-0000-0000-0000-000000133105',
  '00000000-0000-0000-0000-000000133106');

INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000133201', '00000000-0000-0000-0000-000000133001', '00000000-0000-0000-0000-000000133101', 'institution_admin', 'S1 L33 Institution Admin', 'active'),
  ('00000000-0000-0000-0000-000000133202', '00000000-0000-0000-0000-000000133001', '00000000-0000-0000-0000-000000133102', 'resident', 'S1 L33 Resident', 'active'),
  ('00000000-0000-0000-0000-000000133203', '00000000-0000-0000-0000-000000133001', '00000000-0000-0000-0000-000000133103', 'director', 'S1 L33 Director', 'active'),
  ('00000000-0000-0000-0000-000000133204', '00000000-0000-0000-0000-000000133001', '00000000-0000-0000-0000-000000133104', 'admin', 'S1 L33 Platform Admin', 'active'),
  ('00000000-0000-0000-0000-000000133205', '00000000-0000-0000-0000-000000133002', '00000000-0000-0000-0000-000000133105', 'institution_admin', 'S1 L33 Suspended Admin', 'active'),
  ('00000000-0000-0000-0000-000000133206', '00000000-0000-0000-0000-000000133002', '00000000-0000-0000-0000-000000133106', 'resident', 'S1 L33 Suspended Resident', 'active');

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active tenant-admin authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.assign_tenant_role(uuid,text)', 'EXECUTE'),
  false,
  'anon cannot execute assign_tenant_role'
);
SELECT is(
  has_function_privilege('authenticated', 'public.assign_tenant_role(uuid,text)', 'EXECUTE'),
  true,
  'authenticated can execute assign_tenant_role'
);

-- 3-5. A resident cannot assign roles; profile and audit trail stay untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'supervisor')$$,
  '42501',
  NULL,
  'resident cannot assign roles'
);
RESET ROLE;
SELECT is(
  (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133202'),
  'resident',
  'refused resident leaves the target role unchanged'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  0,
  'refused resident writes no assign_role audit row'
);

-- 6-7. A director is not a role-assignment authority (assign-role allows only
-- institution_admin/admin).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'supervisor')$$,
  '42501',
  NULL,
  'director cannot assign roles'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  0,
  'refused director writes no assign_role audit row'
);

-- 8-9. An institution_admin cannot mint the platform-wide admin role.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'admin')$$,
  '42501',
  NULL,
  'institution_admin cannot assign the admin role'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  0,
  'refused admin destination writes no assign_role audit row'
);

-- 10-12. Invalid role, foreign-tenant target and last-admin demotion reject.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'owner')$$,
  '22023',
  NULL,
  'unknown destination role is rejected'
);
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133206', 'supervisor')$$,
  'P0002',
  NULL,
  'profile in another tenant is not found'
);
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133201', 'supervisor')$$,
  'P0003',
  NULL,
  'sole institution_admin cannot be demoted'
);
RESET ROLE;
SELECT is(
  (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133201'),
  'institution_admin',
  'refused last-admin demotion leaves the role unchanged'
);
SELECT is(
  (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133202'),
  'resident',
  'rejected calls leave the target role unchanged'
);

-- 15. A tenant admin of a suspended tenant is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133105","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000133002"}}';
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133206', 'supervisor')$$,
  '42501',
  NULL,
  'institution_admin of a suspended tenant cannot assign roles'
);

-- 16-20. Active institution_admin assigns supervisor; profile, epoch bump and
-- before/after audit row commit together.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT is(
  (public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'supervisor') ->> 'role'),
  'supervisor',
  'active institution_admin assigns supervisor through the RPC'
);
RESET ROLE;
SELECT is(
  (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133202'),
  'supervisor',
  'profile stores the assigned role'
);
SELECT is(
  (SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133202'),
  1,
  'role change bumps the target auth_epoch'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'
     AND user_id = '00000000-0000-0000-0000-000000133101'
     AND resource_type = 'profiles'
     AND resource_id = '00000000-0000-0000-0000-000000133202'
     AND changes = '{"before":{"role":"resident"},"after":{"role":"supervisor"}}'::jsonb),
  1,
  'role change writes one before/after assign_role audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  1,
  'role change writes exactly one assign_role audit row'
);

-- 21-22. Assigning the same role is a no-op and writes no new audit row.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT is(
  (public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'supervisor') ->> 'unchanged'),
  'true',
  'assigning the same role reports unchanged'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  1,
  'unchanged role writes no additional audit row'
);

-- 23-25. An admin actor may assign the admin role to an MFA-enrolled profile.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133104","role":"authenticated","app_metadata":{"user_role":"admin","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT is(
  (public.assign_tenant_role('00000000-0000-0000-0000-000000133203', 'admin') ->> 'role'),
  'admin',
  'admin actor assigns the admin role through the RPC'
);
RESET ROLE;
SELECT is(
  (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133203'),
  'admin',
  'target profile stores the admin role'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  2,
  'admin assignment writes one additional assign_role audit row'
);

-- 26-28. Audit insert failure rolls the role change back (fail closed).
CREATE OR REPLACE FUNCTION public.s1_33_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'assign_role' AND NEW.changes->'after'->>'role' = 'resident' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_33_reject_audit_trigger
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s1_33_reject_audit();

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000133101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000133001"}}';
SELECT throws_ok(
  $$SELECT public.assign_tenant_role('00000000-0000-0000-0000-000000133202', 'resident')$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts the role assignment'
);
RESET ROLE;
SELECT is(
  (SELECT role FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000133202'),
  'supervisor',
  'failed audit insert rolls the role change back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000133001'
     AND action = 'assign_role'),
  2,
  'failed audit insert leaves no extra assign_role row'
);

DROP TRIGGER s1_33_reject_audit_trigger ON public.audit_logs;
DROP FUNCTION public.s1_33_reject_audit();

SELECT * FROM finish();
ROLLBACK;
