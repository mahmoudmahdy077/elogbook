-- E1-L2/H3: residents cannot read another resident's approval request.
BEGIN;
SELECT plan(3);
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-000000008001','Approval Tenant','approval-scope','institution',encode(gen_random_bytes(32),'hex'))
ON CONFLICT (id) DO NOTHING;
INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000008101','00000000-0000-0000-0000-000000000000','as-a@example.com'),
  ('00000000-0000-0000-0000-000000008102','00000000-0000-0000-0000-000000000000','as-b@example.com'),
  ('00000000-0000-0000-0000-000000008103','00000000-0000-0000-0000-000000000000','as-sup@example.com')
ON CONFLICT (id) DO NOTHING;
DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-000000008101','00000000-0000-0000-0000-000000008102','00000000-0000-0000-0000-000000008103');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name) VALUES
  ('00000000-0000-0000-0000-000000008201','00000000-0000-0000-0000-000000008001','00000000-0000-0000-0000-000000008101','resident','As A'),
  ('00000000-0000-0000-0000-000000008202','00000000-0000-0000-0000-000000008001','00000000-0000-0000-0000-000000008102','resident','As B'),
  ('00000000-0000-0000-0000-000000008203','00000000-0000-0000-0000-000000008001','00000000-0000-0000-0000-000000008103','supervisor','As Sup');
INSERT INTO case_templates (id, tenant_id, specialty, name, fields)
VALUES ('00000000-0000-0000-0000-000000008301','00000000-0000-0000-0000-000000008001','surgery','As T','[]')
ON CONFLICT (id) DO NOTHING;
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified)
VALUES ('00000000-0000-0000-0000-000000008401','00000000-0000-0000-0000-000000008001','00000000-0000-0000-0000-000000008201','00000000-0000-0000-0000-000000008301','2026-11-01','{}'::jsonb,'pending',true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO approval_requests (id, entry_id, tenant_id, supervisor_id, status, comment)
VALUES ('00000000-0000-0000-0000-000000008501','00000000-0000-0000-0000-000000008401','00000000-0000-0000-0000-000000008001','00000000-0000-0000-0000-000000008203','pending','Needs review')
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000008101","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000008001","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-000000008401'), 1::bigint, 'resident A reads the request on their own entry');

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000008102","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000008001","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-000000008401'), 0::bigint, 'resident B cannot read A approval request');

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000008103","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000008001","user_role":"supervisor"}}';
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-000000008401'), 1::bigint, 'supervisor still sees the tenant inbox row');
ROLLBACK;
