-- p2_22 — comments are visible only on the caller's own cases, or to supervisors+.
BEGIN;
SELECT plan(3);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-0000000002c1', 'Comment Tenant', 'comment-tenant', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email)
VALUES
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-000000000000', 'com-a@example.com'),
  ('00000000-0000-0000-0000-0000000002c2', '00000000-0000-0000-0000-000000000000', 'com-b@example.com'),
  ('00000000-0000-0000-0000-0000000002c3', '00000000-0000-0000-0000-000000000000', 'com-sup@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-0000000002c1',
  '00000000-0000-0000-0000-0000000002c2',
  '00000000-0000-0000-0000-0000000002c3'
);
INSERT INTO profiles (id, tenant_id, user_id, role, full_name)
VALUES
  ('00000000-0000-0000-0000-0000000003c1', '00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000002c1', 'resident', 'Com A'),
  ('00000000-0000-0000-0000-0000000003c2', '00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000002c2', 'resident', 'Com B'),
  ('00000000-0000-0000-0000-0000000003c3', '00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000002c3', 'supervisor', 'Com Sup');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields)
VALUES ('00000000-0000-0000-0000-0000000004c1', '00000000-0000-0000-0000-0000000002c1', 'surgery', 'Com T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified)
VALUES
  ('00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000003c1', '00000000-0000-0000-0000-0000000004c1', '2026-11-20', '{}'::jsonb, 'pending', true),
  ('00000000-0000-0000-0000-0000000005c2', '00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000003c2', '00000000-0000-0000-0000-0000000004c1', '2026-11-21', '{}'::jsonb, 'pending', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO comments (tenant_id, entry_id, author_id, body)
VALUES
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000005c1', '00000000-0000-0000-0000-0000000003c3', 'Note on A'),
  ('00000000-0000-0000-0000-0000000002c1', '00000000-0000-0000-0000-0000000005c2', '00000000-0000-0000-0000-0000000003c3', 'Note on B');

-- Resident A sees only the comment on A's case.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000002c1","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000002c1","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM comments), 1::bigint, 'resident sees comments on own case only');

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000002c2","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000002c1","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM comments), 1::bigint, 'other resident sees only their own comment');

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000002c3","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000002c1","user_role":"supervisor"}}';
SELECT is((SELECT count(*) FROM comments), 2::bigint, 'supervisor sees every tenant comment');

ROLLBACK;
