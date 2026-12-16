-- s3_02 — dashboard resident_counts restored + tenant-wide cases index (S3 loop 2).
--
-- 20261028010000 and 20261126000300 replaced get_dashboard_data without the
-- resident_counts aggregate that the web dashboard still reads, so director+
-- resident counts silently fell back to 0. This pins the restored aggregate
-- (total and approved per resident, soft-deleted rows excluded, scoped to
-- director+ only, existing pending/total stats preserved) and the partial
-- (tenant_id, created_at DESC) index used by the tenant-wide cases listing.
BEGIN;
SELECT plan(11);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000003b001', 'S3 Counts', 's3-counts', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000003b101', '00000000-0000-0000-0000-000000000000', 's3-ra@example.com'),
  ('00000000-0000-0000-0000-00000003b102', '00000000-0000-0000-0000-000000000000', 's3-rb@example.com'),
  ('00000000-0000-0000-0000-00000003b103', '00000000-0000-0000-0000-000000000000', 's3-sup@example.com'),
  ('00000000-0000-0000-0000-00000003b104', '00000000-0000-0000-0000-000000000000', 's3-dir@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000003b101',
  '00000000-0000-0000-0000-00000003b102',
  '00000000-0000-0000-0000-00000003b103',
  '00000000-0000-0000-0000-00000003b104');

-- A director profile requires a verified factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000003b104', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000003b201', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b101', 'resident', 'S3 Resident A', 'active'),
  ('00000000-0000-0000-0000-00000003b202', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b102', 'resident', 'S3 Resident B', 'active'),
  ('00000000-0000-0000-0000-00000003b203', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b103', 'supervisor', 'S3 Supervisor', 'active'),
  ('00000000-0000-0000-0000-00000003b204', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b104', 'director', 'S3 Director', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000003b301', '00000000-0000-0000-0000-00000003b001', 'surgery', 'S3 Template', '[]')
ON CONFLICT (id) DO NOTHING;

-- Seed mixed statuses under the supervisor claims: SEC-002 only lets
-- supervisor+ insert pre-approved rows.
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000003b103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000003b001","user_role":"supervisor"}}',
  true);

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified, deleted_at) VALUES
  ('00000000-0000-0000-0000-00000003b401', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b201', '00000000-0000-0000-0000-00000003b301', '2026-12-01', '{}'::jsonb, 'pending', true, NULL),
  ('00000000-0000-0000-0000-00000003b402', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b201', '00000000-0000-0000-0000-00000003b301', '2026-12-02', '{}'::jsonb, 'approved', true, NULL),
  ('00000000-0000-0000-0000-00000003b403', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b201', '00000000-0000-0000-0000-00000003b301', '2026-12-03', '{}'::jsonb, 'approved', true, NULL),
  ('00000000-0000-0000-0000-00000003b404', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b201', '00000000-0000-0000-0000-00000003b301', '2026-12-04', '{}'::jsonb, 'approved', true, NOW()),
  ('00000000-0000-0000-0000-00000003b405', '00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b202', '00000000-0000-0000-0000-00000003b301', '2026-12-05', '{}'::jsonb, 'draft', true, NULL);

-- Director: sees per-resident counts for the tenant, soft-deleted excluded.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000003b104","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000003b001","user_role":"director"}}';

SELECT is(
  jsonb_typeof(public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->'resident_counts'),
  'array',
  'director receives resident_counts as an array'
);
SELECT is(
  (SELECT (elem->>'total')::int
     FROM jsonb_array_elements(public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->'resident_counts') elem
    WHERE elem->>'resident_id' = '00000000-0000-0000-0000-00000003b201'),
  3,
  'resident A total excludes the soft-deleted approved case'
);
SELECT is(
  (SELECT (elem->>'approved')::int
     FROM jsonb_array_elements(public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->'resident_counts') elem
    WHERE elem->>'resident_id' = '00000000-0000-0000-0000-00000003b201'),
  2,
  'resident A approved count excludes the soft-deleted row'
);
SELECT is(
  (SELECT (elem->>'total')::int
     FROM jsonb_array_elements(public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->'resident_counts') elem
    WHERE elem->>'resident_id' = '00000000-0000-0000-0000-00000003b202'),
  1,
  'resident B draft counts toward total'
);
SELECT is(
  (SELECT (elem->>'approved')::int
     FROM jsonb_array_elements(public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->'resident_counts') elem
    WHERE elem->>'resident_id' = '00000000-0000-0000-0000-00000003b202'),
  0,
  'resident B has zero approved cases'
);
SELECT is(
  (public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->>'pending_approvals')::int,
  1,
  'director pending_approvals still counts tenant-wide pending cases'
);
SELECT is(
  (public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b204', 'director')->>'total_residents')::int,
  2,
  'director total_residents still counts tenant residents'
);

-- Resident: must not receive other residents' aggregated counts.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000003b101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000003b001","user_role":"resident"}}';
SELECT is(
  public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b201', 'resident')->'resident_counts',
  '[]'::jsonb,
  'resident receives an empty resident_counts array'
);

-- Supervisor: dashboard UI does not render resident counts; keep it empty.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000003b103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000003b001","user_role":"supervisor"}}';
SELECT is(
  public.get_dashboard_data('00000000-0000-0000-0000-00000003b001', '00000000-0000-0000-0000-00000003b203', 'supervisor')->'resident_counts',
  '[]'::jsonb,
  'supervisor receives an empty resident_counts array'
);

-- Index backing tenant-wide newest-first cases listing.
RESET ROLE;
SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'case_entries'
      AND indexname = 'idx_case_entries_tenant_created'
      AND indexdef ILIKE '%(tenant_id, created_at DESC)%'
      AND indexdef ILIKE '%deleted_at IS NULL%'
  ),
  'partial index idx_case_entries_tenant_created(tenant_id, created_at DESC) exists'
);
SELECT ok(
  NOT has_function_privilege('anon', 'public.get_dashboard_data(uuid,uuid,text)', 'execute'),
  'anon still cannot execute get_dashboard_data after the replacement'
);

ROLLBACK;
