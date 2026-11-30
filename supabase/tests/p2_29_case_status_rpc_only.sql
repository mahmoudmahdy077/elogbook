-- E1-L2/H6: direct status changes are denied; submit/approve RPCs still work.
BEGIN;
SELECT plan(10);
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000b001','Guard Tenant','guard-tenant','institution',encode(gen_random_bytes(32),'hex')),
  ('00000000-0000-0000-0000-00000000b002','Guard Solo','guard-solo','individual',encode(gen_random_bytes(32),'hex'))
ON CONFLICT (id) DO NOTHING;
INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-000000000000','guard-r@example.com'),
  ('00000000-0000-0000-0000-00000000b102','00000000-0000-0000-0000-000000000000','guard-s@example.com'),
  ('00000000-0000-0000-0000-00000000b103','00000000-0000-0000-0000-000000000000','guard-i@example.com')
ON CONFLICT (id) DO NOTHING;
DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-00000000b101','00000000-0000-0000-0000-00000000b102','00000000-0000-0000-0000-00000000b103');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name) VALUES
  ('00000000-0000-0000-0000-00000000b201','00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000b101','resident','Guard R'),
  ('00000000-0000-0000-0000-00000000b202','00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000b102','supervisor','Guard S'),
  ('00000000-0000-0000-0000-00000000b203','00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-00000000b103','resident','Guard I');
INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000b301','00000000-0000-0000-0000-00000000b001','surgery','Guard T','[]'),
  ('00000000-0000-0000-0000-00000000b302','00000000-0000-0000-0000-00000000b002','surgery','Guard Solo T','[]')
ON CONFLICT (id) DO NOTHING;
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000b401','00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000b201','00000000-0000-0000-0000-00000000b301','2026-11-01','{}'::jsonb,'draft',true),
  ('00000000-0000-0000-0000-00000000b402','00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-00000000b201','00000000-0000-0000-0000-00000000b301','2026-11-02','{}'::jsonb,'pending',true),
  ('00000000-0000-0000-0000-00000000b403','00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-00000000b203','00000000-0000-0000-0000-00000000b302','2026-11-03','{}'::jsonb,'draft',true)
ON CONFLICT (id) DO NOTHING;

-- Resident A: direct draft -> pending denied, content edit still works, submit RPC works.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000b101","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000b001","user_role":"resident"}}';
SELECT throws_ok($$UPDATE public.case_entries SET status='pending' WHERE id='00000000-0000-0000-0000-00000000b401'$$,'42501',NULL,'resident cannot set pending directly');
SELECT lives_ok($$UPDATE public.case_entries SET field_values='{"note":"edited"}'::jsonb WHERE id='00000000-0000-0000-0000-00000000b401'$$,'resident can still edit draft content');
SELECT is(
  (SELECT public.submit_case_operation('guard-op-pend', 'update',
    '00000000-0000-0000-0000-00000000b401', '{"status":"pending"}'::jsonb) ->> 'error'),
  'policy: status_requires_submit_rpc',
  'resident cannot submit through the operation RPC'
);
SELECT is((SELECT (public.submit_case('00000000-0000-0000-0000-00000000b401')->>'status')), 'pending', 'submit_case moves draft to pending');

-- Individual tenant: submit auto-approves.
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000b103","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000b002","user_role":"resident"}}';
SELECT is((SELECT (public.submit_case('00000000-0000-0000-0000-00000000b403')->>'status')), 'approved', 'individual submit auto-approves');

-- Supervisor: direct pending -> approved denied; approve_case works and writes the approval row.
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000b102","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000b001","user_role":"supervisor"}}';
SELECT is(
  (SELECT public.submit_case_operation('guard-op-appr', 'update',
    '00000000-0000-0000-0000-00000000b402', '{"status":"approved"}'::jsonb) ->> 'error'),
  'policy: status_requires_submit_rpc',
  'supervisor cannot approve through the operation RPC'
);
SELECT is(
  (SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-00000000b402'),
  0::bigint,
  'denied operation created no approval side-effect row'
);
SELECT throws_ok($$UPDATE public.case_entries SET status='approved' WHERE id='00000000-0000-0000-0000-00000000b402'$$,'42501',NULL,'supervisor cannot patch pending -> approved');
SELECT is((SELECT (public.approve_case('00000000-0000-0000-0000-00000000b402','00000000-0000-0000-0000-00000000b102','ok')->>'success')), 'true', 'approve_case RPC still succeeds');
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-00000000b402' AND status='approved'), 1::bigint, 'approve_case wrote the approval side-effect row');
ROLLBACK;
