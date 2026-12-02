-- SKILLS25 loop 3 — cross-tenant write scope on rotations, scholarly activities
-- and shared reflections, plus the duty-hours RPC.
--
-- The hardening migration of 2026-11-26 dropped each table's blanket tenant
-- policy and kept older role-only write policies. Permissive policies are OR'd,
-- so a director of tenant A could write tenant B's rows. Each assertion below
-- is an attack from a director of tenant A against tenant B.
BEGIN;
SELECT plan(14);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000003a001', 'S3 Tenant A', 's3-tenant-a', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000003a002', 'S3 Tenant B', 's3-tenant-b', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000003a101', '00000000-0000-0000-0000-000000000000', 's3-dir-a@example.com'),
  ('00000000-0000-0000-0000-00000003a102', '00000000-0000-0000-0000-000000000000', 's3-res-a@example.com'),
  ('00000000-0000-0000-0000-00000003a103', '00000000-0000-0000-0000-000000000000', 's3-res-b@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000003a101',
  '00000000-0000-0000-0000-00000003a102',
  '00000000-0000-0000-0000-00000003a103');

-- A director profile requires a verified factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000003a101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000003a201', '00000000-0000-0000-0000-00000003a001', '00000000-0000-0000-0000-00000003a101', 'director', 'S3 Director A', 'active'),
  ('00000000-0000-0000-0000-00000003a202', '00000000-0000-0000-0000-00000003a001', '00000000-0000-0000-0000-00000003a102', 'resident', 'S3 Resident A', 'active'),
  ('00000000-0000-0000-0000-00000003a203', '00000000-0000-0000-0000-00000003a002', '00000000-0000-0000-0000-00000003a103', 'resident', 'S3 Resident B', 'active');

INSERT INTO rotations (id, tenant_id, resident_id, title, start_date, end_date) VALUES
  ('00000000-0000-0000-0000-00000003a301', '00000000-0000-0000-0000-00000003a001', '00000000-0000-0000-0000-00000003a202', 'A rotation', '2026-12-01', '2026-12-31'),
  ('00000000-0000-0000-0000-00000003a302', '00000000-0000-0000-0000-00000003a002', '00000000-0000-0000-0000-00000003a203', 'B rotation', '2026-12-01', '2026-12-31');

INSERT INTO scholarly_activities (id, tenant_id, resident_id, activity_type, title) VALUES
  ('00000000-0000-0000-0000-00000003a401', '00000000-0000-0000-0000-00000003a001', '00000000-0000-0000-0000-00000003a202', 'poster', 'A poster'),
  ('00000000-0000-0000-0000-00000003a402', '00000000-0000-0000-0000-00000003a002', '00000000-0000-0000-0000-00000003a203', 'poster', 'B poster');

INSERT INTO reflections (id, tenant_id, author_id, reflection_type, title, body, shared) VALUES
  ('00000000-0000-0000-0000-00000003a501', '00000000-0000-0000-0000-00000003a001', '00000000-0000-0000-0000-00000003a202', 'clinical', 'A reflection', 'A body', true),
  ('00000000-0000-0000-0000-00000003a502', '00000000-0000-0000-0000-00000003a002', '00000000-0000-0000-0000-00000003a203', 'clinical', 'B reflection', 'B body', true);

-- Row-count probes: a data-modifying CTE cannot sit inside a pgTAP
-- assertion, so each attempt runs in a DO block and records its row count.
CREATE TEMP TABLE s3_attempt (label TEXT PRIMARY KEY, affected BIGINT, denied BOOLEAN NOT NULL DEFAULT FALSE) ON COMMIT DROP;
GRANT SELECT, INSERT ON s3_attempt TO authenticated;

-- Director A.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000003a101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000003a001","user_role":"director"}}';


-- Control: the director still sees and edits their own tenant.
SELECT is((SELECT count(*) FROM public.rotations WHERE id = '00000000-0000-0000-0000-00000003a301'), 1::bigint,
  'control: director A sees tenant A rotations');
DO $$ DECLARE c BIGINT; BEGIN
  UPDATE public.rotations SET title = 'A edited' WHERE id = '00000000-0000-0000-0000-00000003a301';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('rot_update_a', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('rot_update_a', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'rot_update_a'), 1::bigint,
  'control: director A updates a tenant A rotation');

-- Rotations: tenant B rows are not writable.
DO $$ DECLARE c BIGINT; BEGIN
  UPDATE public.rotations SET title = 'hijacked' WHERE id = '00000000-0000-0000-0000-00000003a302';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('rot_update_b', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('rot_update_b', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'rot_update_b'), 0::bigint,
  'director A cannot update a tenant B rotation');
DO $$ DECLARE c BIGINT; BEGIN
  DELETE FROM public.rotations WHERE id = '00000000-0000-0000-0000-00000003a302';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('rot_delete_b', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('rot_delete_b', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'rot_delete_b'), 0::bigint,
  'director A cannot delete a tenant B rotation');
SELECT throws_ok($$
  INSERT INTO public.rotations (tenant_id, resident_id, title, start_date, end_date)
  VALUES ('00000000-0000-0000-0000-00000003a002', '00000000-0000-0000-0000-00000003a203', 'planted', '2026-12-05', '2026-12-06')
$$, '42501', NULL, 'director A cannot insert a rotation into tenant B');

-- Scholarly activities: same hole, same fix.
DO $$ DECLARE c BIGINT; BEGIN
  UPDATE public.scholarly_activities SET title = 'hijacked' WHERE id = '00000000-0000-0000-0000-00000003a402';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('sch_update_b', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('sch_update_b', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'sch_update_b'), 0::bigint,
  'director A cannot update a tenant B scholarly activity');
DO $$ DECLARE c BIGINT; BEGIN
  DELETE FROM public.scholarly_activities WHERE id = '00000000-0000-0000-0000-00000003a402';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('sch_delete_b', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('sch_delete_b', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'sch_delete_b'), 0::bigint,
  'director A cannot delete a tenant B scholarly activity');
SELECT throws_ok($$
  INSERT INTO public.scholarly_activities (tenant_id, resident_id, activity_type, title)
  VALUES ('00000000-0000-0000-0000-00000003a002', '00000000-0000-0000-0000-00000003a203', 'poster', 'planted')
$$, '42501', NULL, 'director A cannot insert a scholarly activity into tenant B');

-- Shared reflections: the shared-with-directors branch carried no tenant.
SELECT is((SELECT count(*) FROM public.reflections WHERE id = '00000000-0000-0000-0000-00000003a501'), 1::bigint,
  'control: director A reads a shared reflection in tenant A');
SELECT is((SELECT count(*) FROM public.reflections WHERE id = '00000000-0000-0000-0000-00000003a502'), 0::bigint,
  'director A cannot read a shared reflection in tenant B');
DO $$ DECLARE c BIGINT; BEGIN
  UPDATE public.reflections SET body = 'hijacked' WHERE id = '00000000-0000-0000-0000-00000003a502';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('ref_update_b', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('ref_update_b', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'ref_update_b'), 0::bigint,
  'director A cannot update a tenant B reflection');
DO $$ DECLARE c BIGINT; BEGIN
  DELETE FROM public.reflections WHERE id = '00000000-0000-0000-0000-00000003a502';
  GET DIAGNOSTICS c = ROW_COUNT;
  INSERT INTO s3_attempt (label, affected) VALUES ('ref_delete_b', c);
EXCEPTION WHEN insufficient_privilege THEN
  INSERT INTO s3_attempt (label, denied) VALUES ('ref_delete_b', TRUE);
END $$;
SELECT is((SELECT affected FROM s3_attempt WHERE label = 'ref_delete_b'), 0::bigint,
  'director A cannot delete a tenant B reflection');

-- Duty-hours RPC: the tenant id in the argument was trusted.
SELECT throws_ok($$SELECT * FROM public.get_duty_4wk_violations('00000000-0000-0000-0000-00000003a002')$$,
  '42501', NULL, 'a caller cannot read another tenant through get_duty_4wk_violations');
SELECT lives_ok($$SELECT * FROM public.get_duty_4wk_violations('00000000-0000-0000-0000-00000003a001')$$,
  'a caller still reads their own tenant duty hours');

ROLLBACK;
