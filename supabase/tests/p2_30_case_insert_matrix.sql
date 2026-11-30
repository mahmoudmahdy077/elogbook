-- p2_30 — case INSERT status matrix (Loop 7).
--
-- Before Loop 7 an active institution resident could INSERT status='pending'
-- directly or through submit_case_operation and skip submit_case (subscription
-- check, approval_requests rows, webhook, push). SEC-002 already denied
-- 'approved', the lapsed-tenant trigger already denied past_due institutions,
-- and individual tenants auto-approve. This file locks the fixed matrix:
-- resident inserts land as draft, pending comes from submit_case, supervisor
-- pre-approved inserts keep an approval row.
BEGIN;
SELECT plan(10);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000c001', 'Loop7 Inst', 'loop7-inst', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000c002', 'Loop7 Lapsed', 'loop7-lapsed', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000c003', 'Loop7 Solo', 'loop7-solo', 'individual', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000c101', '00000000-0000-0000-0000-000000000000', 'loop7-r@example.com'),
  ('00000000-0000-0000-0000-00000000c102', '00000000-0000-0000-0000-000000000000', 'loop7-s@example.com'),
  ('00000000-0000-0000-0000-00000000c103', '00000000-0000-0000-0000-000000000000', 'loop7-lapsed@example.com'),
  ('00000000-0000-0000-0000-00000000c104', '00000000-0000-0000-0000-000000000000', 'loop7-solo@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000c101','00000000-0000-0000-0000-00000000c102',
  '00000000-0000-0000-0000-00000000c103','00000000-0000-0000-0000-00000000c104');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000c201', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000c101', 'resident', 'Loop7 R', 'active'),
  ('00000000-0000-0000-0000-00000000c202', '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000c102', 'supervisor', 'Loop7 S', 'active'),
  ('00000000-0000-0000-0000-00000000c203', '00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-00000000c103', 'resident', 'Loop7 Lapsed', 'active'),
  ('00000000-0000-0000-0000-00000000c204', '00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-00000000c104', 'resident', 'Loop7 Solo', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000c301', '00000000-0000-0000-0000-00000000c001', 'surgery', 'Loop7 T', '[]'),
  ('00000000-0000-0000-0000-00000000c303', '00000000-0000-0000-0000-00000000c003', 'surgery', 'Loop7 Solo T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-000000000001', 'past_due')
ON CONFLICT DO NOTHING;

-- Active institution resident: pre-approved insert stays denied (SEC-002).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000c101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000c001","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000c201','00000000-0000-0000-0000-00000000c301','2026-12-01','approved',true)
$$,'42501',NULL,'resident cannot insert an approved case');

-- Active institution resident: pending lands as draft (Loop 7).
SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified, client_operation_id)
  VALUES ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000c201','00000000-0000-0000-0000-00000000c301','2026-12-01','pending',true,'p230-direct-1')
$$,'institution resident pending insert is accepted');
SELECT is(
  (SELECT status FROM public.case_entries WHERE client_operation_id = 'p230-direct-1'),
  'draft',
  'institution resident insert is forced to draft'
);

-- Active institution resident through the offline operation RPC: same rule.
SELECT is(
  (SELECT public.submit_case_operation('p230-op-1', 'insert', NULL,
    '{"template_id":"00000000-0000-0000-0000-00000000c301","case_date":"2026-12-01","status":"pending","is_deidentified":true}'::jsonb)
   ->> 'success'),
  'true',
  'resident operation insert is accepted'
);
RESET ROLE;
SELECT is(
  (SELECT status FROM public.case_entries WHERE client_operation_id = 'p230-op-1'),
  'draft',
  'resident operation insert also lands as draft'
);

-- Lapsed institution tenant: the subscription guard still answers first.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000c103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000c002","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000c002','00000000-0000-0000-0000-00000000c203','2026-12-01','pending',true)
$$,'42501',NULL,'lapsed institution tenant cannot insert a pending case');

-- Supervisor+ pre-approved insert stays allowed, now with an approval row.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000c102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000c001","user_role":"supervisor"}}';
SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000c202','00000000-0000-0000-0000-00000000c301','2026-12-02','approved',true)
$$,'supervisor may insert a pre-approved case');
RESET ROLE;
SELECT is(
  (SELECT count(*) FROM public.approval_requests ar
    JOIN public.case_entries ce ON ce.id = ar.entry_id
   WHERE ce.resident_id = '00000000-0000-0000-0000-00000000c202'
     AND ce.case_date = '2026-12-02'
     AND ar.status = 'approved'),
  1::bigint,
  'supervisor pre-approved insert records exactly one approval row'
);

-- Individual tenant: pending is auto-approved (unchanged).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000c104","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000c003","user_role":"resident"}}';
SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified, client_operation_id)
  VALUES ('00000000-0000-0000-0000-00000000c003','00000000-0000-0000-0000-00000000c204','00000000-0000-0000-0000-00000000c303','2026-12-01','pending',true,'p230-solo-1')
$$,'individual tenant pending insert is accepted');
SELECT is(
  (SELECT status FROM public.case_entries WHERE client_operation_id = 'p230-solo-1'),
  'approved',
  'individual tenant insert still auto-approves'
);

ROLLBACK;
