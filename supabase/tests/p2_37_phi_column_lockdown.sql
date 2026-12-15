-- p2_37: F4 — authenticated cannot SELECT raw patient_mrn/patient_dob from
-- case_entries; masked display and audited reveal RPCs preserve legitimate
-- flows and cross-tenant isolation.
BEGIN;
SELECT plan(28);

-- Fixtures: two tenants, supervisors, residents, one identified case.
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES
  ('00000000-0000-0000-0000-0000000f4a01', 'F4 Tenant A', 'f4-tenant-a', 'institution', 'salt-f4-a'),
  ('00000000-0000-0000-0000-0000000f4b01', 'F4 Tenant B', 'f4-tenant-b', 'institution', 'salt-f4-b')
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f4a11', '00000000-0000-0000-0000-000000000000', 'f4-resident-a@example.com'),
  ('00000000-0000-0000-0000-0000000f4a12', '00000000-0000-0000-0000-000000000000', 'f4-supervisor-a@example.com'),
  ('00000000-0000-0000-0000-0000000f4b13', '00000000-0000-0000-0000-000000000000', 'f4-supervisor-b@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-0000000f4a11',
  '00000000-0000-0000-0000-0000000f4a12',
  '00000000-0000-0000-0000-0000000f4b13'
);
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-0000000f4c01', '00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f4a11', 'resident', 'F4 Resident A', 'active'),
  ('00000000-0000-0000-0000-0000000f4c02', '00000000-0000-0000-0000-0000000f4a01', '00000000-0000-0000-0000-0000000f4a12', 'supervisor', 'F4 Supervisor A', 'active'),
  ('00000000-0000-0000-0000-0000000f4c03', '00000000-0000-0000-0000-0000000f4b01', '00000000-0000-0000-0000-0000000f4b13', 'supervisor', 'F4 Supervisor B', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields)
VALUES ('00000000-0000-0000-0000-0000000f4d01', '00000000-0000-0000-0000-0000000f4a01', 'surgery', 'F4 Template A', '[]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- Identifiable rows are only allowed when the data-mode policy permits them.
UPDATE installation_policy SET phi_ready = true, allow_identifiable = true WHERE id = 1;
UPDATE tenants SET allow_identifiable = true, data_mode_requested = 'identifiable'
WHERE id = '00000000-0000-0000-0000-0000000f4a01';

-- Insert the fixture as a draft: inserting 'approved' directly from the
-- fixture session has no supervisor+ JWT claim and is (correctly) rejected by
-- the SEC-002 INSERT guard. Promote it through the real workflow so RLS and
-- the status/approval triggers are exercised legitimately.
INSERT INTO case_entries (
  id, tenant_id, resident_id, template_id, patient_mrn, patient_dob,
  case_date, field_values, status, is_deidentified
) VALUES (
  '00000000-0000-0000-0000-0000000f4e01',
  '00000000-0000-0000-0000-0000000f4a01',
  '00000000-0000-0000-0000-0000000f4c01',
  '00000000-0000-0000-0000-0000000f4d01',
  'MRN-PHI-1234', '1980-01-02', '2026-12-01', '{}'::jsonb, 'draft', false
) ON CONFLICT (id) DO NOTHING;

-- Fixture setup: resident owner submits draft -> pending, supervisor A approves.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f4a11","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f4a01","user_role":"resident"}}';
SELECT is(
  (public.submit_case('00000000-0000-0000-0000-0000000f4e01') ->> 'status'),
  'pending',
  'fixture setup: resident submit_case moves draft to pending'
);
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f4a12","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f4a01","user_role":"supervisor"}}';
SELECT is(
  (public.approve_case('00000000-0000-0000-0000-0000000f4e01', '00000000-0000-0000-0000-0000000f4a12', 'fixture approval') ->> 'success'),
  'true',
  'fixture setup: supervisor approve_case approves the case'
);
RESET ROLE;
SET LOCAL request.jwt.claims TO '{}';

-- 1. Privilege assertions.
SELECT is(has_table_privilege('authenticated', 'public.case_entries', 'SELECT'), false,
  'authenticated no longer has table-level SELECT on case_entries');
SELECT is(has_column_privilege('authenticated', 'public.case_entries', 'patient_mrn', 'SELECT'), false,
  'authenticated cannot SELECT patient_mrn');
SELECT is(has_column_privilege('authenticated', 'public.case_entries', 'patient_dob', 'SELECT'), false,
  'authenticated cannot SELECT patient_dob');
SELECT is(has_column_privilege('authenticated', 'public.case_entries', 'id', 'SELECT'), true,
  'authenticated still has SELECT on non-PHI columns');
SELECT is(has_table_privilege('authenticated', 'public.case_entries', 'INSERT'), true,
  'authenticated INSERT privilege on case_entries is unchanged');
SELECT is(has_function_privilege('anon', 'public.reveal_case_phi(uuid)', 'EXECUTE'), false,
  'anon cannot execute reveal_case_phi');
SELECT is(has_function_privilege('anon', 'public.get_case_phi_display(uuid[])', 'EXECUTE'), false,
  'anon cannot execute get_case_phi_display');
SELECT is(has_function_privilege('authenticated', 'public.reveal_case_phi(uuid)', 'EXECUTE'), true,
  'authenticated can execute reveal_case_phi');
SELECT is(has_function_privilege('authenticated', 'public.get_case_phi_display(uuid[])', 'EXECUTE'), true,
  'authenticated can execute get_case_phi_display');

-- 2. Supervisor A: direct raw PHI reads fail; safe reads and RPCs work.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f4a12","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f4a01","user_role":"supervisor"}}';

SELECT throws_ok(
  $$SELECT patient_mrn FROM public.case_entries WHERE id = '00000000-0000-0000-0000-0000000f4e01'$$,
  '42501', NULL,
  'supervisor cannot SELECT patient_mrn directly through PostgREST SQL'
);
SELECT throws_ok(
  $$SELECT patient_dob FROM public.case_entries WHERE id = '00000000-0000-0000-0000-0000000f4e01'$$,
  '42501', NULL,
  'supervisor cannot SELECT patient_dob directly through PostgREST SQL'
);
SELECT is(
  (SELECT status FROM public.case_entries WHERE id = '00000000-0000-0000-0000-0000000f4e01'),
  'approved',
  'supervisor can still read non-PHI case columns'
);
SELECT is(
  (SELECT mrn_masked FROM public.get_case_phi_display(ARRAY['00000000-0000-0000-0000-0000000f4e01']::uuid[])),
  '***-**-1234',
  'display RPC returns masked MRN only'
);
SELECT is(
  (SELECT dob_masked FROM public.get_case_phi_display(ARRAY['00000000-0000-0000-0000-0000000f4e01']::uuid[])),
  '****-**-02',
  'display RPC returns masked DOB only'
);
SELECT is(
  (SELECT has_phi FROM public.get_case_phi_display(ARRAY['00000000-0000-0000-0000-0000000f4e01']::uuid[])),
  true,
  'display RPC reports has_phi'
);
SELECT is(
  public.reveal_case_phi('00000000-0000-0000-0000-0000000f4e01'),
  jsonb_build_object(
    'id', '00000000-0000-0000-0000-0000000f4e01',
    'tenant_id', '00000000-0000-0000-0000-0000000f4a01',
    'resident_id', '00000000-0000-0000-0000-0000000f4c01',
    'is_deidentified', false,
    'patient_mrn', 'MRN-PHI-1234',
    'patient_dob', '1980-01-02',
    'revealed', true
  ),
  'audited reveal RPC returns raw identifiers for the tenant supervisor'
);
RESET ROLE;
SELECT is(
  (SELECT count(*) FROM public.audit_logs
    WHERE action = 'phi_view' AND resource_type = 'case_entry'
      AND resource_id = '00000000-0000-0000-0000-0000000f4e01'),
  1::bigint,
  'reveal RPC wrote one immutable phi_view audit row'
);
SELECT is(
  (SELECT user_id FROM public.audit_logs
    WHERE action = 'phi_view' AND resource_id = '00000000-0000-0000-0000-0000000f4e01'),
  '00000000-0000-0000-0000-0000000f4a12'::uuid,
  'phi_view audit row attributes the caller'
);

-- 3. Resident owner: still cannot read raw columns; reveal works and audits.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f4a11","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f4a01","user_role":"resident"}}';
SELECT throws_ok(
  $$SELECT patient_mrn FROM public.case_entries WHERE id = '00000000-0000-0000-0000-0000000f4e01'$$,
  '42501', NULL,
  'resident owner cannot SELECT patient_mrn directly'
);
SELECT is(
  (public.reveal_case_phi('00000000-0000-0000-0000-0000000f4e01') ->> 'patient_mrn'),
  'MRN-PHI-1234',
  'resident owner can reveal their own case through the audited RPC'
);
RESET ROLE;
SELECT is(
  (SELECT count(*) FROM public.audit_logs
    WHERE action = 'phi_view' AND resource_id = '00000000-0000-0000-0000-0000000f4e01'),
  2::bigint,
  'resident reveal added a second audit row'
);

-- 4. Cross-tenant supervisor: RLS hides safe columns; RPCs return nothing.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f4b13","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f4b01","user_role":"supervisor"}}';
SELECT is(
  (SELECT count(*) FROM public.case_entries WHERE id = '00000000-0000-0000-0000-0000000f4e01'),
  0::bigint,
  'cross-tenant safe-column read returns zero rows'
);
SELECT is(
  public.reveal_case_phi('00000000-0000-0000-0000-0000000f4e01'),
  NULL::jsonb,
  'cross-tenant reveal RPC returns no case'
);
SELECT is(
  (SELECT count(*) FROM public.get_case_phi_display(ARRAY['00000000-0000-0000-0000-0000000f4e01']::uuid[])),
  0::bigint,
  'cross-tenant display RPC returns no rows'
);
RESET ROLE;
SELECT is(
  (SELECT count(*) FROM public.audit_logs
    WHERE action = 'phi_view' AND resource_id = '00000000-0000-0000-0000-0000000f4e01'),
  2::bigint,
  'cross-tenant attempt wrote no audit row and leaked nothing'
);

-- 5. Anonymous callers cannot execute the reveal RPC.
SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT public.reveal_case_phi('00000000-0000-0000-0000-0000000f4e01')$$,
  '42501', NULL,
  'anon cannot execute reveal_case_phi'
);

RESET ROLE;
ROLLBACK;
