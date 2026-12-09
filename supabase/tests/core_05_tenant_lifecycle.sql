-- core_05 — tenant lifecycle: suspension and offboarding block the case
-- workflow.
--
-- CORE loop 5, closing CORE-1 G4. Before the guard, tenants.status was checked
-- only in the web submit core, so a suspended tenant's resident could insert a
-- draft or call submit_case directly and a supervisor could still approve.
BEGIN;
SELECT plan(8);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt, status) VALUES
  ('00000000-0000-0000-0000-000000000a01', 'Core Active', 'core-active', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000000a02', 'Core Suspended', 'core-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000000a03', 'Core Archived', 'core-archived', 'institution', encode(gen_random_bytes(32), 'hex'), 'archived')
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000000b01', '00000000-0000-0000-0000-000000000000', 'core5-active@example.com'),
  ('00000000-0000-0000-0000-000000000b02', '00000000-0000-0000-0000-000000000000', 'core5-susp@example.com'),
  ('00000000-0000-0000-0000-000000000b03', '00000000-0000-0000-0000-000000000000', 'core5-sup@example.com'),
  ('00000000-0000-0000-0000-000000000b04', '00000000-0000-0000-0000-000000000000', 'core5-arch@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000000b01','00000000-0000-0000-0000-000000000b02',
  '00000000-0000-0000-0000-000000000b03','00000000-0000-0000-0000-000000000b04');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000000c01', '00000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000b01', 'resident', 'Core Active Resident', 'active'),
  ('00000000-0000-0000-0000-000000000c02', '00000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000b02', 'resident', 'Core Susp Resident', 'active'),
  ('00000000-0000-0000-0000-000000000c03', '00000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000b03', 'supervisor', 'Core Susp Supervisor', 'active'),
  ('00000000-0000-0000-0000-000000000c04', '00000000-0000-0000-0000-000000000a03', '00000000-0000-0000-0000-000000000b04', 'resident', 'Core Archived Resident', 'active');

INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES
  ('00000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-000000000a03', '00000000-0000-0000-0000-000000000001', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-000000000d01', '00000000-0000-0000-0000-000000000a01', 'surgery', 'Core Active T', '[]'),
  ('00000000-0000-0000-0000-000000000d02', '00000000-0000-0000-0000-000000000a02', 'surgery', 'Core Susp T', '[]')
ON CONFLICT (id) DO NOTHING;

-- Cases that must exist before the tenant is suspended: the draft used for a
-- direct submit attempt and a pending case used for an approve attempt.
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-000000000e01', '00000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000c02', '00000000-0000-0000-0000-000000000d02', '2026-12-01', 'draft', true),
  ('00000000-0000-0000-0000-000000000e02', '00000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-000000000c02', '00000000-0000-0000-0000-000000000d02', '2026-12-01', 'pending', true);

-- Suspend the tenant only now, so the fixtures above are legal.
UPDATE public.tenants SET status = 'suspended' WHERE id = '00000000-0000-0000-0000-000000000a02';

-- ---------------------------------------------------------------------------
-- Active tenant: control.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000000b01","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000000a01","user_role":"resident"}}';
SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-000000000a01','00000000-0000-0000-0000-000000000c01','00000000-0000-0000-0000-000000000d01','2026-12-01','draft',true)
$$, 'an active tenant resident can still create a draft');

SELECT is(
  public.submit_case((SELECT id FROM public.case_entries
    WHERE tenant_id = '00000000-0000-0000-0000-000000000a01' ORDER BY created_at DESC LIMIT 1))->>'status',
  'pending',
  'an active tenant can still submit'
);

-- ---------------------------------------------------------------------------
-- Suspended tenant: create, submit and approve are refused.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000000b02","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000000a02","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-000000000a02','00000000-0000-0000-0000-000000000c02','00000000-0000-0000-0000-000000000d02','2026-12-02','draft',true)
$$, '42501', NULL, 'a suspended tenant cannot create a case');

SELECT throws_ok($$
  SELECT public.submit_case('00000000-0000-0000-0000-000000000e01')
$$, '42501', NULL, 'a suspended tenant cannot submit a draft');

SELECT is(
  (SELECT status FROM public.case_entries WHERE id = '00000000-0000-0000-0000-000000000e01'),
  'draft',
  'the refused submit leaves the draft untouched'
);

SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000000b03","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000000a02","user_role":"supervisor"}}';
SELECT throws_ok($$
  SELECT public.approve_case('00000000-0000-0000-0000-000000000e02', '00000000-0000-0000-0000-000000000b03', 'ok')
$$, '42501', NULL, 'a suspended tenant cannot approve a pending case');

SELECT is(
  (SELECT status FROM public.case_entries WHERE id = '00000000-0000-0000-0000-000000000e02'),
  'pending',
  'the refused approve leaves the case pending'
);

-- ---------------------------------------------------------------------------
-- Archived (offboarded) tenant: no new case.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000000b04","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000000a03","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-000000000a03','00000000-0000-0000-0000-000000000c04','00000000-0000-0000-0000-000000000d01','2026-12-02','draft',true)
$$, '42501', NULL, 'an archived tenant cannot create a case');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
