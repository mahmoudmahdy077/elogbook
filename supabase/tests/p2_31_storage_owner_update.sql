-- p2_31 — storage UPDATE cannot leave the caller's own case folder (H7).
--
-- case_att_update_owner's USING clause was owner-scoped, but WITH CHECK only
-- checked the tenant folder, so a resident could rename their own object into
-- another resident's case folder and then read or overwrite that PHI.
BEGIN;
SELECT plan(3);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000d001', 'Loop7 Store', 'loop7-store', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000d101', '00000000-0000-0000-0000-000000000000', 'loop7-store-a@example.com'),
  ('00000000-0000-0000-0000-00000000d102', '00000000-0000-0000-0000-000000000000', 'loop7-store-b@example.com'),
  ('00000000-0000-0000-0000-00000000d103', '00000000-0000-0000-0000-000000000000', 'loop7-store-s@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000d101','00000000-0000-0000-0000-00000000d102',
  '00000000-0000-0000-0000-00000000d103');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d101', 'resident', 'Store A', 'active'),
  ('00000000-0000-0000-0000-00000000d202', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d102', 'resident', 'Store B', 'active'),
  ('00000000-0000-0000-0000-00000000d203', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d103', 'supervisor', 'Store S', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000d301', '00000000-0000-0000-0000-00000000d001', 'surgery', 'Store T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000d401', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d301', '2026-12-01', '{}'::jsonb, 'draft', true),
  ('00000000-0000-0000-0000-00000000d402', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d202', '00000000-0000-0000-0000-00000000d301', '2026-12-02', '{}'::jsonb, 'draft', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.objects (id, bucket_id, name) VALUES
  ('00000000-0000-0000-0000-00000000d501', 'case-attachments', 'loop7-store/00000000-0000-0000-0000-00000000d401/report.pdf'),
  ('00000000-0000-0000-0000-00000000d502', 'case-attachments', 'loop7-store/00000000-0000-0000-0000-00000000d402/private.pdf')
ON CONFLICT (id) DO NOTHING;

-- Owner renames a file inside their own case folder: allowed.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d001","user_role":"resident"}}';
SELECT lives_ok($$
  UPDATE storage.objects
     SET name = 'loop7-store/00000000-0000-0000-0000-00000000d401/renamed.pdf'
   WHERE id = '00000000-0000-0000-0000-00000000d501'
$$,'owner may rename a file in their own case folder');

-- Owner moves the same object into another resident's case folder: denied.
SELECT throws_ok($$
  UPDATE storage.objects
     SET name = 'loop7-store/00000000-0000-0000-0000-00000000d402/stolen.pdf'
   WHERE id = '00000000-0000-0000-0000-00000000d501'
$$,'42501',NULL,'owner cannot move an object into another resident case folder');

-- Supervisor may move a tenant object (role-based branch of the policy).
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d001","user_role":"supervisor"}}';
SELECT lives_ok($$
  UPDATE storage.objects
     SET name = 'loop7-store/00000000-0000-0000-0000-00000000d402/moved.pdf'
   WHERE id = '00000000-0000-0000-0000-00000000d502'
$$,'supervisor may move a tenant object');

ROLLBACK;
