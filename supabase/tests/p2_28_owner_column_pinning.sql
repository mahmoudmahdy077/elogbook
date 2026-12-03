-- E1-L2/H5: owner columns are immutable; body edits still work.
BEGIN;
SELECT plan(8);
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000a001','Pin Tenant','pin-scope','institution',encode(gen_random_bytes(32),'hex'))
ON CONFLICT (id) DO NOTHING;
INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000a101','00000000-0000-0000-0000-000000000000','pin-a@example.com'),
  ('00000000-0000-0000-0000-00000000a102','00000000-0000-0000-0000-000000000000','pin-b@example.com'),
  ('00000000-0000-0000-0000-00000000a103','00000000-0000-0000-0000-000000000000','pin-s@example.com')
ON CONFLICT (id) DO NOTHING;
DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-00000000a101','00000000-0000-0000-0000-00000000a102','00000000-0000-0000-0000-00000000a103');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name) VALUES
  ('00000000-0000-0000-0000-00000000a201','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a101','resident','Pin A'),
  ('00000000-0000-0000-0000-00000000a202','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a102','resident','Pin B'),
  ('00000000-0000-0000-0000-00000000a203','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a103','supervisor','Pin S');
INSERT INTO case_templates (id, tenant_id, specialty, name, fields)
VALUES ('00000000-0000-0000-0000-00000000a301','00000000-0000-0000-0000-00000000a001','surgery','Pin T','[]')
ON CONFLICT (id) DO NOTHING;
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified)
VALUES ('00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a201','00000000-0000-0000-0000-00000000a301','2026-11-01','{}'::jsonb,'pending',true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO comments (id, entry_id, tenant_id, author_id, body)
VALUES ('00000000-0000-0000-0000-00000000a501','00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a201','Mine')
ON CONFLICT (id) DO NOTHING;
INSERT INTO reflections (id, tenant_id, author_id, reflection_type, title, body)
VALUES ('00000000-0000-0000-0000-00000000a601','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a201','clinical','Mine','Mine')
ON CONFLICT (id) DO NOTHING;
INSERT INTO faculty_evaluations (id, tenant_id, evaluator_id, resident_id, evaluation_date, clinical_skills, professionalism, procedures, comments)
VALUES ('00000000-0000-0000-0000-00000000a701','00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a203','00000000-0000-0000-0000-00000000a201','2026-11-01',4,4,4,'Mine')
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000a101","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000a001","user_role":"resident"}}';
SELECT lives_ok($$UPDATE public.comments SET body='edited' WHERE id='00000000-0000-0000-0000-00000000a501'$$,'author edits comment body');
SELECT throws_ok($$UPDATE public.comments SET author_id='00000000-0000-0000-0000-00000000a202' WHERE id='00000000-0000-0000-0000-00000000a501'$$,'42501',NULL,'author cannot change comment author_id');
SELECT lives_ok($$UPDATE public.reflections SET body='edited' WHERE id='00000000-0000-0000-0000-00000000a601'$$,'author edits reflection body');
SELECT throws_ok($$UPDATE public.reflections SET author_id='00000000-0000-0000-0000-00000000a202' WHERE id='00000000-0000-0000-0000-00000000a601'$$,'42501',NULL,'author cannot change reflection author_id');

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000a103","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000a001","user_role":"supervisor"}}';
SELECT lives_ok($$UPDATE public.comments SET body='sup edited' WHERE id='00000000-0000-0000-0000-00000000a501'$$,'supervisor edits comment body');
SELECT throws_ok($$UPDATE public.comments SET author_id='00000000-0000-0000-0000-00000000a202' WHERE id='00000000-0000-0000-0000-00000000a501'$$,'42501',NULL,'supervisor cannot change comment author_id');
SELECT lives_ok($$UPDATE public.faculty_evaluations SET comments='sup edited' WHERE id='00000000-0000-0000-0000-00000000a701'$$,'supervisor edits faculty evaluation body');
SELECT throws_ok($$UPDATE public.faculty_evaluations SET evaluator_id='00000000-0000-0000-0000-00000000a202' WHERE id='00000000-0000-0000-0000-00000000a701'$$,'42501',NULL,'supervisor cannot change evaluator_id');
ROLLBACK;
