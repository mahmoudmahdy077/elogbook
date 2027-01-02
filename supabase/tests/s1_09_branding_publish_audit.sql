-- S1-L37 — branding publish writes config, revision and audit row atomically.
-- Only active director/institution_admin/admin actors of an active tenant with
-- an entitled active subscription may publish; validation, suspended tenants,
-- cross-tenant isolation, audit failures and revision failures leave the
-- published branding, revision history and audit trail untouched.
BEGIN;
SELECT plan(49);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000137101', '00000000-0000-0000-0000-000000000000', 's1-l37-admin@example.com'),
  ('00000000-0000-0000-0000-000000137102', '00000000-0000-0000-0000-000000000000', 's1-l37-resident@example.com'),
  ('00000000-0000-0000-0000-000000137103', '00000000-0000-0000-0000-000000000000', 's1-l37-director@example.com'),
  ('00000000-0000-0000-0000-000000137104', '00000000-0000-0000-0000-000000000000', 's1-l37-suspended@example.com'),
  ('00000000-0000-0000-0000-000000137105', '00000000-0000-0000-0000-000000000000', 's1-l37-basic@example.com')
ON CONFLICT (id) DO NOTHING;

-- High-privilege profiles require an enrolled MFA factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000137101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000137103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000137104', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000137105', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-000000137001', 'S1 L37 Branding', 's1-l37-branding', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000137002', 'S1 L37 Suspended', 's1-l37-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'suspended'),
  ('00000000-0000-0000-0000-000000137003', 'S1 L37 Basic', 's1-l37-basic', 'institution', encode(gen_random_bytes(32), 'hex'), 'active')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status, custom_branding = '{}'::jsonb;

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000137101',
  '00000000-0000-0000-0000-000000137102',
  '00000000-0000-0000-0000-000000137103',
  '00000000-0000-0000-0000-000000137104',
  '00000000-0000-0000-0000-000000137105');

INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000137201', '00000000-0000-0000-0000-000000137001', '00000000-0000-0000-0000-000000137101', 'institution_admin', 'S1 L37 Admin', 'active'),
  ('00000000-0000-0000-0000-000000137202', '00000000-0000-0000-0000-000000137001', '00000000-0000-0000-0000-000000137102', 'resident', 'S1 L37 Resident', 'active'),
  ('00000000-0000-0000-0000-000000137203', '00000000-0000-0000-0000-000000137001', '00000000-0000-0000-0000-000000137103', 'director', 'S1 L37 Director', 'active'),
  ('00000000-0000-0000-0000-000000137204', '00000000-0000-0000-0000-000000137002', '00000000-0000-0000-0000-000000137104', 'institution_admin', 'S1 L37 Suspended Admin', 'active'),
  ('00000000-0000-0000-0000-000000137205', '00000000-0000-0000-0000-000000137003', '00000000-0000-0000-0000-000000137105', 'institution_admin', 'S1 L37 Basic Admin', 'active');

-- Tenant 137001 and 137002 are on Institution Enterprise (custom_branding
-- flag true); tenant 137003 is on Institution Basic (flag absent).
INSERT INTO public.subscriptions (tenant_id, plan_id, status) VALUES
  ('00000000-0000-0000-0000-000000137001', '00000000-0000-0000-0000-000000000005', 'active'),
  ('00000000-0000-0000-0000-000000137002', '00000000-0000-0000-0000-000000000005', 'active'),
  ('00000000-0000-0000-0000-000000137003', '00000000-0000-0000-0000-000000000003', 'active');

-- 1-3. Function privileges: never anon; authenticated and service_role allowed
-- (the RPC enforces live active tenant-admin authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.publish_tenant_branding(jsonb,boolean)', 'EXECUTE'),
  false,
  'anon cannot execute publish_tenant_branding'
);
SELECT is(
  has_function_privilege('authenticated', 'public.publish_tenant_branding(jsonb,boolean)', 'EXECUTE'),
  true,
  'authenticated can execute publish_tenant_branding'
);
SELECT is(
  has_function_privilege('service_role', 'public.publish_tenant_branding(jsonb,boolean)', 'EXECUTE'),
  true,
  'service_role can execute publish_tenant_branding'
);

-- 4-7. A resident cannot publish; branding, revisions and audit stay untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT is(
  public.publish_tenant_branding('{"primary_color":"#007AFF"}'::jsonb, false) ->> 'error',
  'forbidden',
  'resident cannot publish branding'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{}'::jsonb,
  'refused resident writes no branding'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND action IN ('branding_update', 'branding_revert')),
  0,
  'refused resident writes no branding audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'),
  0,
  'refused resident writes no theme revision'
);

-- 8-10. Admin of a suspended tenant cannot publish.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137104","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137002"}}';
SELECT is(
  public.publish_tenant_branding('{"primary_color":"#007AFF"}'::jsonb, false) ->> 'error',
  'forbidden',
  'suspended tenant admin cannot publish branding'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137002'
     AND action IN ('branding_update', 'branding_revert')),
  0,
  'suspended tenant refusal writes no branding audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137002'),
  0,
  'suspended tenant refusal writes no theme revision'
);

-- 11-14. Admin without the custom_branding plan entitlement is refused in the DB.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137105","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137003"}}';
SELECT is(
  public.publish_tenant_branding('{"primary_color":"#007AFF"}'::jsonb, false) ->> 'error',
  'Custom branding is not available on your plan',
  'plan gate is enforced in the database'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137003'),
  '{}'::jsonb,
  'plan-gated refusal leaves branding untouched'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137003'
     AND action IN ('branding_update', 'branding_revert')),
  0,
  'plan-gated refusal writes no branding audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137003'),
  0,
  'plan-gated refusal writes no theme revision'
);

-- 15. A caller without an auth.uid() is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{}';
SELECT is(
  public.publish_tenant_branding('{"primary_color":"#007AFF"}'::jsonb, false) ->> 'error',
  'forbidden',
  'unauthenticated caller cannot publish branding'
);
RESET ROLE;

-- 16-23. Config validation rejects disallowed keys, bad shapes and bad values.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT is(
  public.publish_tenant_branding('{"primary_color":"#007AFF","custom_css":"x"}'::jsonb, false) ->> 'error',
  'disallowed theme key: custom_css',
  'disallowed branding key is rejected'
);
SELECT is(
  public.publish_tenant_branding('{"primary_color":"blue"}'::jsonb, false) ->> 'error',
  'primary_color must be a hex color like #007AFF',
  'non-hex primary color is rejected'
);
SELECT is(
  public.publish_tenant_branding('{"density":"spacious"}'::jsonb, false) ->> 'error',
  'density must be compact or comfortable',
  'unknown density is rejected'
);
SELECT is(
  public.publish_tenant_branding('{"primary_color":123}'::jsonb, false) ->> 'error',
  'primary_color must be a non-empty string',
  'non-string branding value is rejected'
);
SELECT is(
  public.publish_tenant_branding('{"institution_name":"   "}'::jsonb, false) ->> 'error',
  'institution_name must be a non-empty string',
  'blank branding value is rejected'
);
SELECT is(
  public.publish_tenant_branding(jsonb_build_object('footer_text', repeat('x', 161)), false) ->> 'error',
  'footer_text too long (max 160)',
  'over-long footer text is rejected'
);
SELECT is(
  public.publish_tenant_branding(NULL, false) ->> 'error',
  'Invalid branding config',
  'null branding config is rejected'
);
SELECT is(
  public.publish_tenant_branding('{"logo_url":"ftp://cdn.example.com/logo.png"}'::jsonb, false) ->> 'error',
  'logo_url must be a valid http(s) URL (max 500 chars)',
  'non-http logo URL is rejected'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{}'::jsonb,
  'rejected configs leave branding untouched'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND action IN ('branding_update', 'branding_revert')),
  0,
  'rejected configs write no branding audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'),
  0,
  'rejected configs write no theme revision'
);

-- 26-31. A director publishes version 1: branding, revision and audit commit together.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT is(
  public.publish_tenant_branding('{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb, false) ->> 'success',
  'true',
  'active director can publish branding'
);
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT is(
  (SELECT r ->> 'version' FROM (SELECT public.publish_tenant_branding('{"primary_color":"#0A84FF"}'::jsonb, false) AS r) s),
  '2',
  'second publish increments the revision version'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{"primary_color":"#0A84FF"}'::jsonb,
  'published branding replaces the stored config'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND version = 1
     AND config = '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb
     AND status = 'published'
     AND created_by = '00000000-0000-0000-0000-000000137103'),
  1,
  'first publish archives the published revision with its author'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND version = 2
     AND config = '{"primary_color":"#0A84FF"}'::jsonb
     AND status = 'published'
     AND created_by = '00000000-0000-0000-0000-000000137103'),
  1,
  'second publish archives version 2 with the published config'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND user_id = '00000000-0000-0000-0000-000000137103'
     AND action = 'branding_update'
     AND resource_type = 'tenant'
     AND resource_id = '00000000-0000-0000-0000-000000137001'
     AND changes->'before' = '{}'::jsonb
     AND changes->'after' = '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb),
  1,
  'director publish writes one before/after branding_update audit row'
);

-- 34-37. An admin updates from a different actor: before/after reflects the
-- live previous config and the audit row records the new actor.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT is(
  (SELECT r ->> 'version' FROM (SELECT public.publish_tenant_branding('{"primary_color":"#34C759"}'::jsonb, false) AS r) s),
  '3',
  'admin publish increments to version 3'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{"primary_color":"#34C759"}'::jsonb,
  'admin publish updates the stored branding'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND version = 3
     AND config = '{"primary_color":"#34C759"}'::jsonb
     AND created_by = '00000000-0000-0000-0000-000000137101'),
  1,
  'admin publish archives version 3 with the admin author'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND user_id = '00000000-0000-0000-0000-000000137101'
     AND action = 'branding_update'
     AND changes->'before' = '{"primary_color":"#0A84FF"}'::jsonb
     AND changes->'after' = '{"primary_color":"#34C759"}'::jsonb),
  1,
  'admin publish audits the live before/after config'
);

-- 38-42. Revert republishes a prior config as a new version with the
-- branding_revert audit action.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT is(
  (SELECT r ->> 'version' FROM (SELECT public.publish_tenant_branding('{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb, true) AS r) s),
  '4',
  'revert publish increments to version 4'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb,
  'revert restores the prior config as the published branding'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND version = 4
     AND config = '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb
     AND created_by = '00000000-0000-0000-0000-000000137101'),
  1,
  'revert archives its own revision version'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND user_id = '00000000-0000-0000-0000-000000137101'
     AND action = 'branding_revert'
     AND changes->'before' = '{"primary_color":"#34C759"}'::jsonb
     AND changes->'after' = '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb),
  1,
  'revert writes one before/after branding_revert audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND action = 'branding_update'),
  3,
  'revert adds no extra branding_update audit row'
);

-- 43-46. Audit failure aborts the publish (fail closed).
CREATE OR REPLACE FUNCTION public.s1_37_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'branding_revert'
     AND NEW.changes->'after'->>'primary_color' = '#111111' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_37_reject_audit_trigger
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s1_37_reject_audit();

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT throws_ok(
  $$SELECT public.publish_tenant_branding('{"primary_color":"#111111"}'::jsonb, true)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts branding publication'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb,
  'failed audit publish rolls the branding update back'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'),
  4,
  'failed audit publish rolls the revision insert back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND action = 'branding_revert'),
  1,
  'failed audit publish leaves no extra branding_revert row'
);

DROP TRIGGER s1_37_reject_audit_trigger ON public.audit_logs;
DROP FUNCTION public.s1_37_reject_audit();

-- 47-50. A revision archive failure aborts the publish (branding and audit
-- rows roll back together).
CREATE OR REPLACE FUNCTION public.s1_37_reject_revision() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.version = 5 THEN
    RAISE EXCEPTION 'revision write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_37_reject_revision_trigger
  BEFORE INSERT ON public.tenant_theme_revisions
  FOR EACH ROW EXECUTE FUNCTION public.s1_37_reject_revision();

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000137101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000137001"}}';
SELECT throws_ok(
  $$SELECT public.publish_tenant_branding('{"primary_color":"#222222"}'::jsonb, false)$$,
  'P0001',
  'revision write failed',
  'revision insert failure aborts branding publication'
);
RESET ROLE;
SELECT is(
  (SELECT custom_branding FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000137001'),
  '{"primary_color":"#007AFF","institution_name":"Clinic"}'::jsonb,
  'failed revision publish rolls the branding update back'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_theme_revisions
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'),
  4,
  'failed revision publish leaves no extra revision row'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000137001'
     AND action = 'branding_update'),
  3,
  'failed revision publish leaves no extra branding_update row'
);

DROP TRIGGER s1_37_reject_revision_trigger ON public.tenant_theme_revisions;
DROP FUNCTION public.s1_37_reject_revision();

SELECT * FROM finish();
ROLLBACK;
