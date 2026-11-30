-- p2_33 — Loop 8: final-state inserts are audited, self-only and tenant-bound.
--
-- Residual 1: supervisor+ could INSERT 'rejected' with no approval row.
-- Residual 2: the service_role claim in the Loop 7 comment was false.
-- Residual 4: a supervisor may insert a final-state case only for themselves.
-- Adversarial finding: the lapsed-tenant INSERT policy was permissive, so it
-- ORed supervisor+ into an allow for another resident or another tenant.
BEGIN;
SELECT plan(10);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000e001', 'Loop8 Pre', 'loop8-pre', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000e002', 'Loop8 Other', 'loop8-other', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000e101', '00000000-0000-0000-0000-000000000000', 'loop8-sup@example.com'),
  ('00000000-0000-0000-0000-00000000e102', '00000000-0000-0000-0000-000000000000', 'loop8-res@example.com'),
  ('00000000-0000-0000-0000-00000000e103', '00000000-0000-0000-0000-000000000000', 'loop8-other@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000e101','00000000-0000-0000-0000-00000000e102',
  '00000000-0000-0000-0000-00000000e103');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000e201', '00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000e101', 'supervisor', 'Loop8 Sup', 'active'),
  ('00000000-0000-0000-0000-00000000e202', '00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-00000000e102', 'resident', 'Loop8 Res', 'active'),
  ('00000000-0000-0000-0000-00000000e203', '00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-00000000e103', 'resident', 'Loop8 Other', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000e301', '00000000-0000-0000-0000-00000000e001', 'surgery', 'Loop8 T', '[]')
ON CONFLICT (id) DO NOTHING;

-- service_role first, before any request.jwt.claims is set: auth.uid() is NULL.
SET LOCAL ROLE service_role;
SELECT is(current_user, 'service_role', 'diagnostic: role is service_role');
SELECT ok(auth.uid() IS NULL, 'diagnostic: no JWT identity');
SELECT is(current_setting('session_replication_role', true), 'origin', 'diagnostic: triggers are active');
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000e202','00000000-0000-0000-0000-00000000e301','2026-12-03','approved',true)
$$,'42501',NULL,'service_role direct pre-approved insert is denied');

SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified, client_operation_id)
  VALUES ('00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000e202','00000000-0000-0000-0000-00000000e301','2026-12-03','pending',true,'p233-svc')
$$,'service_role pending import is accepted');
RESET ROLE;
SELECT is(
  (SELECT status FROM public.case_entries WHERE client_operation_id = 'p233-svc'),
  'pending',
  'service_role pending import keeps its status'
);

-- Supervisor pre-rejected insert (own case) stays allowed and is recorded.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e001","user_role":"supervisor"}}';
SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified, client_operation_id)
  VALUES ('00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000e201','00000000-0000-0000-0000-00000000e301','2026-12-03','rejected',true,'p233-rej')
$$,'supervisor may insert a pre-rejected case');
RESET ROLE;
SELECT is(
  (SELECT ar.status FROM public.approval_requests ar
    JOIN public.case_entries ce ON ce.id = ar.entry_id
   WHERE ce.client_operation_id = 'p233-rej'),
  'rejected',
  'pre-rejected insert records a rejected approval row'
);

-- A supervisor may not create a final-state case for another resident.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e001","user_role":"supervisor"}}';
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000e001','00000000-0000-0000-0000-00000000e202','00000000-0000-0000-0000-00000000e301','2026-12-03','approved',true)
$$,'42501',NULL,'supervisor cannot pre-approve another resident case');

-- ... nor insert into another tenant (the permissive lapsed policy used to
-- OR this through; it is RESTRICTIVE as of loop 8).
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000e002','00000000-0000-0000-0000-00000000e203','2026-12-03','draft',true)
$$,'42501',NULL,'supervisor cannot insert a case into another tenant');

ROLLBACK;
