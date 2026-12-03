-- p2_32 — storage tenant isolation: tenant A cannot see tenant B objects.
--
-- The storage API authorizes createSignedUrl / download by running the
-- caller's SELECT against storage.objects, so this pgTAP assertion is the
-- policy-level proof that a signed URL for a B path cannot be issued to an A
-- user. The HTTP createSignedUrl call itself is not exercised by db-tests
-- (psql only); see LOOPS.md Loop 7 for that residual gap.
BEGIN;
SELECT plan(3);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000d601', 'Loop7 A', 'loop7-a', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000d602', 'Loop7 B', 'loop7-b', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000d611', '00000000-0000-0000-0000-000000000000', 'loop7-iso-r@example.com'),
  ('00000000-0000-0000-0000-00000000d612', '00000000-0000-0000-0000-000000000000', 'loop7-iso-s@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000d611','00000000-0000-0000-0000-00000000d612');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000d621', '00000000-0000-0000-0000-00000000d601', '00000000-0000-0000-0000-00000000d611', 'resident', 'Iso A R', 'active'),
  ('00000000-0000-0000-0000-00000000d622', '00000000-0000-0000-0000-00000000d601', '00000000-0000-0000-0000-00000000d612', 'supervisor', 'Iso A S', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000d631', '00000000-0000-0000-0000-00000000d601', 'surgery', 'Iso A T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000d641', '00000000-0000-0000-0000-00000000d601', '00000000-0000-0000-0000-00000000d621', '00000000-0000-0000-0000-00000000d631', '2026-12-01', '{}'::jsonb, 'draft', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.objects (id, bucket_id, name) VALUES
  ('00000000-0000-0000-0000-00000000d651', 'case-attachments', 'loop7-a/00000000-0000-0000-0000-00000000d641/own.pdf'),
  ('00000000-0000-0000-0000-00000000d652', 'case-attachments', 'loop7-b/00000000-0000-0000-0000-00000000d699/secret.pdf')
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d611","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d601","user_role":"resident"}}';

-- A resident of tenant A sees their own tenant's object.
SELECT is(
  (SELECT count(*) FROM storage.objects
    WHERE name = 'loop7-a/00000000-0000-0000-0000-00000000d641/own.pdf'),
  1::bigint,
  'tenant A resident sees their own tenant object'
);

-- ... but no tenant B object, so no signed URL can be minted for it.
SELECT is(
  (SELECT count(*) FROM storage.objects WHERE name LIKE 'loop7-b/%'),
  0::bigint,
  'tenant A resident cannot see any tenant B object'
);

SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d612","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d601","user_role":"supervisor"}}';
SELECT is(
  (SELECT count(*) FROM storage.objects WHERE name LIKE 'loop7-b/%'),
  0::bigint,
  'tenant A supervisor cannot see any tenant B object'
);

ROLLBACK;
