-- S1-L35 — SCIM token creation and revocation write the audit row atomically.
-- Only active institution_admin/admin actors of an active tenant may execute
-- the RPCs; validation, suspended tenants, cross-tenant tokens and audit
-- failures leave the stored token state untouched.
BEGIN;
SELECT plan(44);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000135101', '00000000-0000-0000-0000-000000000000', 's1-l35-admin@example.com'),
  ('00000000-0000-0000-0000-000000135102', '00000000-0000-0000-0000-000000000000', 's1-l35-resident@example.com'),
  ('00000000-0000-0000-0000-000000135103', '00000000-0000-0000-0000-000000000000', 's1-l35-director@example.com'),
  ('00000000-0000-0000-0000-000000135104', '00000000-0000-0000-0000-000000000000', 's1-l35-suspended@example.com')
ON CONFLICT (id) DO NOTHING;

-- High-privilege profiles require an enrolled MFA factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000135101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000135103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000135104', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-000000135001', 'S1 L35 Hospital', 's1-l35-hospital', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000135002', 'S1 L35 Suspended', 's1-l35-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'suspended')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000135101',
  '00000000-0000-0000-0000-000000135102',
  '00000000-0000-0000-0000-000000135103',
  '00000000-0000-0000-0000-000000135104');

INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000135201', '00000000-0000-0000-0000-000000135001', '00000000-0000-0000-0000-000000135101', 'institution_admin', 'S1 L35 Admin', 'active'),
  ('00000000-0000-0000-0000-000000135202', '00000000-0000-0000-0000-000000135001', '00000000-0000-0000-0000-000000135102', 'resident', 'S1 L35 Resident', 'active'),
  ('00000000-0000-0000-0000-000000135203', '00000000-0000-0000-0000-000000135001', '00000000-0000-0000-0000-000000135103', 'director', 'S1 L35 Director', 'active'),
  ('00000000-0000-0000-0000-000000135204', '00000000-0000-0000-0000-000000135002', '00000000-0000-0000-0000-000000135104', 'institution_admin', 'S1 L35 Suspended Admin', 'active');

-- 1-4. Function privileges: never anon, allowed for authenticated (the RPCs
-- enforce active tenant-admin authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.create_scim_token(text,text)', 'EXECUTE'),
  false,
  'anon cannot execute create_scim_token'
);
SELECT is(
  has_function_privilege('authenticated', 'public.create_scim_token(text,text)', 'EXECUTE'),
  true,
  'authenticated can execute create_scim_token'
);
SELECT is(
  has_function_privilege('anon', 'public.revoke_scim_token(uuid)', 'EXECUTE'),
  false,
  'anon cannot execute revoke_scim_token'
);
SELECT is(
  has_function_privilege('authenticated', 'public.revoke_scim_token(uuid)', 'EXECUTE'),
  true,
  'authenticated can execute revoke_scim_token'
);

-- 5-7. A resident cannot create tokens; storage and audit stay untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.create_scim_token(repeat('a', 64), 'Okta')$$,
  '42501',
  NULL,
  'resident cannot create SCIM tokens'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'),
  0,
  'refused resident writes no SCIM token'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  0,
  'refused resident writes no scim_token_create audit row'
);

-- 8-9. A director (GET-only on SCIM) cannot create tokens.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.create_scim_token(repeat('a', 64), 'Okta')$$,
  '42501',
  NULL,
  'director cannot create SCIM tokens'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  0,
  'refused director writes no scim_token_create audit row'
);

-- 10-14. Validation rejects missing/malformed hashes and overlong descriptions.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.create_scim_token(NULL, 'Okta')$$,
  '22023',
  NULL,
  'null token hash is rejected'
);
SELECT throws_ok(
  $$SELECT public.create_scim_token('not-a-hash', 'Okta')$$,
  '22023',
  NULL,
  'malformed token hash is rejected'
);
SELECT throws_ok(
  $$SELECT public.create_scim_token(repeat('a', 64), repeat('x', 201))$$,
  '22023',
  NULL,
  'overlong description is rejected'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'),
  0,
  'validation failures write no SCIM token'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  0,
  'validation failures write no scim_token_create audit row'
);

-- 15-16. A tenant admin of a suspended tenant is refused and writes nothing.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135104","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135002"}}';
SELECT throws_ok(
  $$SELECT public.create_scim_token(repeat('a', 64), 'Okta')$$,
  '42501',
  NULL,
  'tenant admin of a suspended tenant cannot create SCIM tokens'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE tenant_id = '00000000-0000-0000-0000-000000135002'),
  0,
  'refused suspended tenant writes no SCIM token'
);

-- 17-20. Active institution admin creates a token; the trimmed description is
-- stored and the before/after audit row commits together.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT is(
  (SELECT (r->'token'->>'description') || ':' || (r->'token'->>'tenant_id') || ':' || (r->'token'->>'created_by')
   FROM (SELECT public.create_scim_token(repeat('a', 64), '  Okta  ') AS r) s),
  'Okta:00000000-0000-0000-0000-000000135001:00000000-0000-0000-0000-000000135101',
  'active institution admin creates a token and gets the trimmed token record'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND token_hash = repeat('a', 64)
     AND description = 'Okta'
     AND created_by = '00000000-0000-0000-0000-000000135101'
     AND revoked_at IS NULL),
  1,
  'created SCIM token row is stored active for the actor tenant'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND user_id = '00000000-0000-0000-0000-000000135101'
     AND action = 'scim_token_create'
     AND resource_type = 'scim_tokens'
     AND resource_id = (SELECT id FROM public.scim_tokens WHERE token_hash = repeat('a', 64))
     AND changes = '{"before":{},"after":{"description":"Okta"}}'::jsonb),
  1,
  'create writes one before/after scim_token_create audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  1,
  'create writes exactly one scim_token_create audit row'
);
SELECT set_config('s1_35.token1', (SELECT id::text FROM public.scim_tokens WHERE token_hash = repeat('a', 64)), true);

-- 21-22. Duplicate token hashes raise a unique violation and write no audit.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.create_scim_token(repeat('a', 64), 'Duplicate')$$,
  '23505',
  NULL,
  'duplicate token hash raises unique violation'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  1,
  'duplicate token hash writes no additional scim_token_create audit row'
);

-- 23-25. Director and resident cannot revoke tokens.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135103","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.revoke_scim_token(current_setting('s1_35.token1')::uuid)$$,
  '42501',
  NULL,
  'director cannot revoke SCIM tokens'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_revoke'),
  0,
  'refused director writes no scim_token_revoke audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE token_hash = repeat('a', 64) AND revoked_at IS NULL),
  1,
  'refused director leaves the token active'
);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.revoke_scim_token(current_setting('s1_35.token1')::uuid)$$,
  '42501',
  NULL,
  'resident cannot revoke SCIM tokens'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_revoke'),
  0,
  'refused resident writes no scim_token_revoke audit row'
);

-- 27-31. Active admin revokes the token; revoked_at and audit commit together.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT is(
  (SELECT (r->>'success') || ':' || (r->>'unchanged')
   FROM (SELECT public.revoke_scim_token(current_setting('s1_35.token1')::uuid) AS r) s),
  'true:false',
  'active institution admin revokes the token through the RPC'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE token_hash = repeat('a', 64) AND revoked_at IS NOT NULL),
  1,
  'revoked token stores revoked_at'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND user_id = '00000000-0000-0000-0000-000000135101'
     AND action = 'scim_token_revoke'
     AND resource_type = 'scim_tokens'
     AND resource_id = (SELECT id FROM public.scim_tokens WHERE token_hash = repeat('a', 64))
     AND changes->'before'->>'revoked_at' IS NULL
     AND changes->'after'->>'revoked_at' IS NOT NULL),
  1,
  'revoke writes one before/after scim_token_revoke audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_revoke'),
  1,
  'revoke writes exactly one scim_token_revoke audit row'
);

-- 31-33. Re-revoking the token is a no-op without a new audit row.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT is(
  (SELECT r->>'unchanged'
   FROM (SELECT public.revoke_scim_token(current_setting('s1_35.token1')::uuid) AS r) s),
  'true',
  're-revoking a revoked token reports unchanged'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_revoke'),
  1,
  'no-op revoke writes no additional scim_token_revoke audit row'
);

-- 34-37. Cross-tenant/missing tokens cannot be revoked and null id is rejected.
INSERT INTO public.scim_tokens (id, tenant_id, token_hash, description, created_by)
VALUES ('00000000-0000-0000-0000-000000135301', '00000000-0000-0000-0000-000000135002', repeat('c', 64), 'Other tenant', '00000000-0000-0000-0000-000000135104');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.revoke_scim_token('00000000-0000-0000-0000-000000135301')$$,
  'P0002',
  'Token not found',
  'other-tenant token cannot be revoked'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE id = '00000000-0000-0000-0000-000000135301' AND revoked_at IS NULL),
  1,
  'refused cross-tenant revoke leaves the other token active'
);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.revoke_scim_token(NULL::uuid)$$,
  '22023',
  NULL,
  'null token id is rejected'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_revoke'),
  1,
  'failed revokes write no additional scim_token_revoke audit row'
);

-- 38-39. Create a second token for the audit-failure rollback checks.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT is(
  (SELECT r->'token'->>'description'
   FROM (SELECT public.create_scim_token(repeat('b', 64), 'Second') AS r) s),
  'Second',
  'active institution admin creates a second token'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  2,
  'second token writes a second scim_token_create audit row'
);
SELECT set_config('s1_35.token2', (SELECT id::text FROM public.scim_tokens WHERE token_hash = repeat('b', 64)), true);

-- 40-44. Audit insert failure rolls token creation/revocation back (fail closed).
CREATE OR REPLACE FUNCTION public.s1_35_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'scim_token_create'
     AND NEW.changes->'after'->>'description' = 'FAIL_CREATE' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.action = 'scim_token_revoke'
     AND EXISTS (
       SELECT 1 FROM public.scim_tokens
       WHERE id = NEW.resource_id AND description = 'Second'
     ) THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_35_reject_audit_trigger
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s1_35_reject_audit();

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.create_scim_token(repeat('d', 64), 'FAIL_CREATE')$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts SCIM token creation'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens WHERE token_hash = repeat('d', 64)),
  0,
  'failed create audit insert rolls the token insert back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000135001'
     AND action = 'scim_token_create'),
  2,
  'failed create audit insert leaves no extra scim_token_create row'
);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000135101","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000135001"}}';
SELECT throws_ok(
  $$SELECT public.revoke_scim_token(current_setting('s1_35.token2')::uuid)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts SCIM token revocation'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.scim_tokens
   WHERE token_hash = repeat('b', 64) AND revoked_at IS NULL),
  1,
  'failed revoke audit insert rolls revoked_at back to null'
);

DROP TRIGGER s1_35_reject_audit_trigger ON public.audit_logs;
DROP FUNCTION public.s1_35_reject_audit();

SELECT * FROM finish();
ROLLBACK;
