-- S1-L36 — SSO config create/update/delete write the audit row atomically.
-- Only active institution_admin/admin actors of an active tenant may execute
-- the RPCs; validation, suspended tenants, cross-tenant access and audit
-- failures leave the stored SSO configuration untouched.
BEGIN;
SELECT plan(51);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000136101', '00000000-0000-0000-0000-000000000000', 's1-l36-admin@example.com'),
  ('00000000-0000-0000-0000-000000136102', '00000000-0000-0000-0000-000000000000', 's1-l36-resident@example.com'),
  ('00000000-0000-0000-0000-000000136103', '00000000-0000-0000-0000-000000000000', 's1-l36-director@example.com'),
  ('00000000-0000-0000-0000-000000136104', '00000000-0000-0000-0000-000000000000', 's1-l36-suspended@example.com')
ON CONFLICT (id) DO NOTHING;

-- High-privilege profiles require an enrolled MFA factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000136101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000136103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000136104', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-000000136001', 'S1 L36 Hospital', 's1-l36-hospital', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000136002', 'S1 L36 Suspended', 's1-l36-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'suspended')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000136101',
  '00000000-0000-0000-0000-000000136102',
  '00000000-0000-0000-0000-000000136103',
  '00000000-0000-0000-0000-000000136104');

INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000136201', '00000000-0000-0000-0000-000000136001', '00000000-0000-0000-0000-000000136101', 'institution_admin', 'S1 L36 Admin', 'active'),
  ('00000000-0000-0000-0000-000000136202', '00000000-0000-0000-0000-000000136001', '00000000-0000-0000-0000-000000136102', 'resident', 'S1 L36 Resident', 'active'),
  ('00000000-0000-0000-0000-000000136203', '00000000-0000-0000-0000-000000136001', '00000000-0000-0000-0000-000000136103', 'director', 'S1 L36 Director', 'active'),
  ('00000000-0000-0000-0000-000000136204', '00000000-0000-0000-0000-000000136002', '00000000-0000-0000-0000-000000136104', 'institution_admin', 'S1 L36 Suspended Admin', 'active');

SELECT set_config('app.encryption_key', 'test-encryption-key', false);

-- 1-4. Function privileges: never anon, allowed for authenticated (the RPCs
-- enforce active tenant-admin authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.store_sso_config(text,text,text,text,text,text,text,text,boolean,uuid)', 'EXECUTE'),
  false,
  'anon cannot execute store_sso_config'
);
SELECT is(
  has_function_privilege('authenticated', 'public.store_sso_config(text,text,text,text,text,text,text,text,boolean,uuid)', 'EXECUTE'),
  true,
  'authenticated can execute store_sso_config'
);
SELECT is(
  has_function_privilege('anon', 'public.delete_sso_config(uuid)', 'EXECUTE'),
  false,
  'anon cannot execute delete_sso_config'
);
SELECT is(
  has_function_privilege('authenticated', 'public.delete_sso_config(uuid)', 'EXECUTE'),
  true,
  'authenticated can execute delete_sso_config'
);

-- 5-7. A resident cannot create SSO configs; storage and audit stay untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity', 'cert', 'client', 'resident-secret', 'resident', true) ->> 'error',
  'forbidden',
  'resident cannot store an SSO config'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'),
  0,
  'refused resident writes no SSO config'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  0,
  'refused resident writes no sso_config_create audit row'
);

-- 8-9. A director (GET-only on SSO) cannot create configs.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity', 'cert', 'client', 'secret', 'resident', true) ->> 'error',
  'forbidden',
  'director cannot store an SSO config'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  0,
  'refused director writes no sso_config_create audit row'
);

-- 10-15. Validation rejects bad protocol, role and missing discovery/metadata URLs.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.store_sso_config('ldap', 'https://idp.example.com/metadata', 'https://idp.example.com/.well-known/openid-configuration', 'entity', 'cert', 'client', 'secret', 'resident', true) ->> 'error',
  'Protocol must be one of: saml, oidc',
  'invalid protocol is rejected'
);
SELECT is(
  public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity', 'cert', 'client', 'secret', 'admin', true) ->> 'error',
  'Role must be one of: resident, supervisor, director, institution_admin',
  'invalid default role is rejected'
);
SELECT is(
  public.store_sso_config('saml', NULL, NULL, 'entity', 'cert', 'client', 'secret', 'resident', true) ->> 'error',
  'SAML requires a metadata URL',
  'SAML without metadata URL is rejected'
);
SELECT is(
  public.store_sso_config('oidc', NULL, NULL, 'entity', 'cert', 'client', 'secret', 'resident', true) ->> 'error',
  'OIDC requires a discovery URL',
  'OIDC without discovery URL is rejected'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'),
  0,
  'validation failures write no SSO config'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  0,
  'validation failures write no sso_config_create audit row'
);

-- 16-17. A tenant admin of a suspended tenant is refused and writes nothing.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136104","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136002"}}';
SELECT is(
  public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity', 'cert', 'client', 'secret', 'resident', true) ->> 'error',
  'forbidden',
  'tenant admin of a suspended tenant cannot store an SSO config'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136002'),
  0,
  'refused suspended tenant writes no SSO config'
);

-- 18-22. Active institution admin creates an OIDC config; encryption and the
-- before/after sso_config_create audit row commit together.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  (SELECT (r->>'success') || ':' || (r->>'tenant_id')
   FROM (SELECT public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity', 'cert', 'client', 'sso-secret-1', 'resident', true) AS r) s),
  'true:00000000-0000-0000-0000-000000136001',
  'active institution admin stores an SSO config'
);
RESET ROLE;
SELECT set_config('s1_36.oidc_id', (SELECT id::text FROM public.tenant_sso_configs WHERE tenant_id = '00000000-0000-0000-0000-000000136001' AND protocol = 'oidc'), true);
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND protocol = 'oidc'
     AND idp_entity_id = 'entity'
     AND default_role = 'resident'
     AND is_active = true
     AND left(client_secret_encrypted, 6) = '\xc30d'),
  1,
  'created SSO config row is stored with encrypted secret'
);
SELECT is(
  (SELECT extensions.pgp_sym_decrypt(client_secret_encrypted::bytea, 'test-encryption-key')
   FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001' AND protocol = 'oidc'),
  'sso-secret-1',
  'stored client secret decrypts back to the submitted secret'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND user_id = '00000000-0000-0000-0000-000000136101'
     AND action = 'sso_config_create'
     AND resource_type = 'tenant_sso_configs'
     AND resource_id = current_setting('s1_36.oidc_id')::uuid
     AND changes = '{"before":{},"after":{"protocol":"oidc","metadata_url":null,"discovery_url":"https://idp.example.com/.well-known/openid-configuration","idp_entity_id":"entity","client_id":"client","default_role":"resident","is_active":true}}'::jsonb),
  1,
  'create writes one before/after sso_config_create audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  1,
  'create writes exactly one sso_config_create audit row'
);

-- 23-24. Duplicate protocol for the tenant raises a unique violation and writes no audit.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT throws_ok(
  $$SELECT public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'other', 'cert', 'client', 'secret', 'resident', true)$$,
  '23505',
  NULL,
  'duplicate protocol raises unique violation'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  1,
  'duplicate protocol writes no additional sso_config_create audit row'
);

-- 25-28. Admin updates the OIDC config without rotating the secret; audit commits.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  (SELECT r->>'success'
   FROM (SELECT public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity-2', 'cert', 'client', NULL, 'supervisor', true, current_setting('s1_36.oidc_id')::uuid) AS r) s),
  'true',
  'active institution admin updates the SSO config'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE id = current_setting('s1_36.oidc_id')::uuid
     AND idp_entity_id = 'entity-2'
     AND default_role = 'supervisor'
     AND extensions.pgp_sym_decrypt(client_secret_encrypted::bytea, 'test-encryption-key') = 'sso-secret-1'),
  1,
  'update applies non-secret fields and preserves the stored secret'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND user_id = '00000000-0000-0000-0000-000000136101'
     AND action = 'sso_config_update'
     AND resource_type = 'tenant_sso_configs'
     AND resource_id = current_setting('s1_36.oidc_id')::uuid
     AND changes->'before'->>'idp_entity_id' = 'entity'
     AND changes->'before'->>'default_role' = 'resident'
     AND changes->'after'->>'idp_entity_id' = 'entity-2'
     AND changes->'after'->>'default_role' = 'supervisor'),
  1,
  'update writes one before/after sso_config_update audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_update'),
  1,
  'update writes exactly one sso_config_update audit row'
);

-- 29-30. Updating a missing/other-tenant config is refused and writes no audit.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'entity-3', 'cert', 'client', NULL, 'resident', true, '00000000-0000-0000-0000-000000136999'::uuid) ->> 'error',
  'SSO config not found or access denied',
  'updating a missing SSO config returns not found'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_update'),
  1,
  'missing config update writes no additional sso_config_update audit row'
);

-- Install the audit-failure trigger for create/update/delete rollback checks.
CREATE OR REPLACE FUNCTION public.s1_36_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'sso_config_create'
     AND NEW.changes->'after'->>'metadata_url' = 'https://fail-create.example.com/metadata' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.action = 'sso_config_update'
     AND NEW.changes->'after'->>'idp_entity_id' = 'FAIL_UPDATE' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.action = 'sso_config_delete'
     AND NEW.changes->'before'->>'protocol' = 'saml' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_36_reject_audit_trigger
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s1_36_reject_audit();

-- 31-33. Audit failure aborts SSO config creation (fail closed).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT throws_ok(
  $$SELECT public.store_sso_config('saml', 'https://fail-create.example.com/metadata', NULL, 'entity', 'cert', 'client', 'saml-secret', 'resident', true)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts SSO config creation'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001' AND protocol = 'saml'),
  0,
  'failed create audit insert rolls the SSO config back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  1,
  'failed create audit insert leaves no extra sso_config_create row'
);

-- 34-35. Creating a valid SAML config still succeeds and audits.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  (SELECT r->>'success'
   FROM (SELECT public.store_sso_config('saml', 'https://idp.example.com/metadata', NULL, 'saml-entity', 'cert', 'client', 'saml-secret', 'resident', true) AS r) s),
  'true',
  'active institution admin stores a SAML config'
);
RESET ROLE;
SELECT set_config('s1_36.saml_id', (SELECT id::text FROM public.tenant_sso_configs WHERE tenant_id = '00000000-0000-0000-0000-000000136001' AND protocol = 'saml'), true);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_create'),
  2,
  'SAML create writes a second sso_config_create audit row'
);

-- 36-38. Audit failure aborts SSO config update and leaves the row unchanged.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT throws_ok(
  $$SELECT public.store_sso_config('oidc', NULL, 'https://idp.example.com/.well-known/openid-configuration', 'FAIL_UPDATE', 'cert', 'client', NULL, 'resident', true, current_setting('s1_36.oidc_id')::uuid)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts SSO config update'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE id = current_setting('s1_36.oidc_id')::uuid AND idp_entity_id = 'entity-2'),
  1,
  'failed update audit insert rolls the SSO config row back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_update'),
  1,
  'failed update audit insert leaves no extra sso_config_update row'
);

-- 39-42. Resident, director and suspended-tenant admin cannot delete; audit untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.delete_sso_config(current_setting('s1_36.oidc_id')::uuid) ->> 'error',
  'forbidden',
  'resident cannot delete an SSO config'
);
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.delete_sso_config(current_setting('s1_36.oidc_id')::uuid) ->> 'error',
  'forbidden',
  'director cannot delete an SSO config'
);
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136104","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136002"}}';
SELECT is(
  public.delete_sso_config(current_setting('s1_36.oidc_id')::uuid) ->> 'error',
  'forbidden',
  'tenant admin of a suspended tenant cannot delete an SSO config'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_delete'),
  0,
  'refused deletes write no sso_config_delete audit row'
);

-- 43-48. Admin delete removes the row and writes the before/after audit atomically.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  (SELECT r->>'success'
   FROM (SELECT public.delete_sso_config(current_setting('s1_36.oidc_id')::uuid) AS r) s),
  'true',
  'active institution admin deletes the SSO config'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001' AND protocol = 'oidc'),
  0,
  'deleted SSO config row is removed'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND user_id = '00000000-0000-0000-0000-000000136101'
     AND action = 'sso_config_delete'
     AND resource_type = 'tenant_sso_configs'
     AND resource_id = current_setting('s1_36.oidc_id')::uuid
     AND changes->'before'->>'protocol' = 'oidc'
     AND changes->'before'->>'idp_entity_id' = 'entity-2'
     AND changes->'after' = '{}'::jsonb),
  1,
  'delete writes one before/after sso_config_delete audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_delete'),
  1,
  'delete writes exactly one sso_config_delete audit row'
);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT is(
  public.delete_sso_config(current_setting('s1_36.oidc_id')::uuid) ->> 'error',
  'SSO config not found',
  'deleting an already deleted SSO config returns not found'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_delete'),
  1,
  'missing config delete writes no additional sso_config_delete audit row'
);

-- 49-52. Audit failure aborts SSO config delete (fail closed).
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000136101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000136001"}}';
SELECT throws_ok(
  $$SELECT public.delete_sso_config(current_setting('s1_36.saml_id')::uuid)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts SSO config delete'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_sso_configs
   WHERE id = current_setting('s1_36.saml_id')::uuid AND protocol = 'saml'),
  1,
  'failed delete audit insert keeps the SSO config row'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000136001'
     AND action = 'sso_config_delete'),
  1,
  'failed delete audit insert leaves no extra sso_config_delete row'
);

DROP TRIGGER s1_36_reject_audit_trigger ON public.audit_logs;
DROP FUNCTION public.s1_36_reject_audit();

SELECT * FROM finish();
ROLLBACK;
