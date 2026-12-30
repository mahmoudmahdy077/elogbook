-- S1-L34 — web module toggles update tenant_settings and write the
-- tenant_modules_update audit row atomically. Only active tenant admins may
-- execute the RPC; validation, suspended tenants and audit failures leave the
-- stored settings untouched.
BEGIN;
SELECT plan(21);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000134101', '00000000-0000-0000-0000-000000000000', 's1-l34-director@example.com'),
  ('00000000-0000-0000-0000-000000134102', '00000000-0000-0000-0000-000000000000', 's1-l34-resident@example.com'),
  ('00000000-0000-0000-0000-000000134103', '00000000-0000-0000-0000-000000000000', 's1-l34-suspended@example.com')
ON CONFLICT (id) DO NOTHING;

-- Director/high-privilege profiles require an enrolled MFA factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000134101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000134103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-000000134001', 'S1 L34 Hospital', 's1-l34-hospital', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000134002', 'S1 L34 Suspended', 's1-l34-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'suspended')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000134101',
  '00000000-0000-0000-0000-000000134102',
  '00000000-0000-0000-0000-000000134103');

INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000134201', '00000000-0000-0000-0000-000000134001', '00000000-0000-0000-0000-000000134101', 'director', 'S1 L34 Director', 'active'),
  ('00000000-0000-0000-0000-000000134202', '00000000-0000-0000-0000-000000134001', '00000000-0000-0000-0000-000000134102', 'resident', 'S1 L34 Resident', 'active'),
  ('00000000-0000-0000-0000-000000134203', '00000000-0000-0000-0000-000000134002', '00000000-0000-0000-0000-000000134103', 'institution_admin', 'S1 L34 Suspended Admin', 'active');

DELETE FROM public.tenant_settings WHERE tenant_id IN (
  '00000000-0000-0000-0000-000000134001',
  '00000000-0000-0000-0000-000000134002');
INSERT INTO public.tenant_settings (tenant_id, features)
VALUES
  ('00000000-0000-0000-0000-000000134001',
   '{"ai_enabled":true,"web_modules":{"benchmarks":true,"custom":"keep"}}'::jsonb);

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active tenant-admin authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.set_tenant_modules(jsonb)', 'EXECUTE'),
  false,
  'anon cannot execute set_tenant_modules'
);
SELECT is(
  has_function_privilege('authenticated', 'public.set_tenant_modules(jsonb)', 'EXECUTE'),
  true,
  'authenticated can execute set_tenant_modules'
);

-- 3-5. A resident cannot toggle modules; settings and audit stay untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000134102","role":"authenticated","app_metadata":{"user_role":"resident","tenant_id":"00000000-0000-0000-0000-000000134001"}}';
SELECT throws_ok(
  $$SELECT public.set_tenant_modules('{"benchmarks":false}'::jsonb)$$,
  '42501',
  NULL,
  'resident cannot toggle tenant modules'
);
RESET ROLE;
SELECT is(
  (SELECT features->'web_modules'->>'benchmarks' FROM public.tenant_settings
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'),
  'true',
  'refused resident leaves the stored module toggle unchanged'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'
     AND action = 'tenant_modules_update'),
  0,
  'refused resident writes no tenant_modules_update audit row'
);

-- 6-10. Validation rejects empty, unknown, non-boolean and null changes.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000134101","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000134001"}}';
SELECT throws_ok(
  $$SELECT public.set_tenant_modules('{}'::jsonb)$$,
  '22023',
  NULL,
  'empty module update is rejected'
);
SELECT throws_ok(
  $$SELECT public.set_tenant_modules('{"nope":false}'::jsonb)$$,
  '22023',
  NULL,
  'unknown module key is rejected'
);
SELECT throws_ok(
  $$SELECT public.set_tenant_modules('{"benchmarks":"false"}'::jsonb)$$,
  '22023',
  NULL,
  'non-boolean module value is rejected'
);
SELECT throws_ok(
  $$SELECT public.set_tenant_modules(NULL::jsonb)$$,
  '22023',
  NULL,
  'null module update is rejected'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'
     AND action = 'tenant_modules_update'),
  0,
  'validation failures write no tenant_modules_update audit row'
);

-- 11-12. A tenant admin of a suspended tenant is refused and writes nothing.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000134103","role":"authenticated","app_metadata":{"user_role":"institution_admin","tenant_id":"00000000-0000-0000-0000-000000134002"}}';
SELECT throws_ok(
  $$SELECT public.set_tenant_modules('{"benchmarks":false}'::jsonb)$$,
  '42501',
  NULL,
  'tenant admin of a suspended tenant cannot toggle modules'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.tenant_settings
   WHERE tenant_id = '00000000-0000-0000-0000-000000134002'),
  0,
  'refused suspended tenant writes no settings row'
);

-- 13-17. Active director toggles modules; settings and before/after audit row
-- commit together while unrelated feature keys survive.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000134101","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000134001"}}';
SELECT is(
  (SELECT (r ->> 'unchanged') || ':' || (r -> 'modules' ->> 'benchmarks') || ':' || (r -> 'modules' ->> 'duty_hours')
   FROM (SELECT public.set_tenant_modules('{"benchmarks":false,"duty_hours":false}'::jsonb) AS r) s),
  'false:false:false',
  'active director toggles modules through the RPC and gets the effective map'
);
RESET ROLE;
SELECT is(
  (SELECT features FROM public.tenant_settings
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'),
  '{"ai_enabled":true,"web_modules":{"benchmarks":false,"custom":"keep","duty_hours":false}}'::jsonb,
  'settings preserve unrelated feature keys and apply the toggles'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'
     AND action = 'tenant_modules_update'
     AND user_id = '00000000-0000-0000-0000-000000134101'
     AND resource_type = 'tenant_settings'
     AND resource_id = '00000000-0000-0000-0000-000000134001'
     AND changes = '{"before":{"web_modules":{"reflections":true,"milestones":true,"benchmarks":true,"compliance":true,"duty_hours":true}},"after":{"web_modules":{"reflections":true,"milestones":true,"benchmarks":false,"compliance":true,"duty_hours":false}}}'::jsonb),
  1,
  'toggle writes one before/after tenant_modules_update audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'
     AND action = 'tenant_modules_update'),
  1,
  'toggle writes exactly one tenant_modules_update audit row'
);

-- 19-20. Re-applying the same toggles is a no-op and writes no new audit row.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000134101","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000134001"}}';
SELECT is(
  (public.set_tenant_modules('{"benchmarks":false,"duty_hours":false}'::jsonb) ->> 'unchanged'),
  'true',
  're-applying the same toggles reports unchanged'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'
     AND action = 'tenant_modules_update'),
  1,
  'no-op toggle writes no additional audit row'
);

-- 21-23. Audit insert failure rolls the toggle change back (fail closed).
CREATE OR REPLACE FUNCTION public.s1_34_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'tenant_modules_update'
     AND NEW.changes->'after'->'web_modules'->>'compliance' = 'false' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_34_reject_audit_trigger
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s1_34_reject_audit();

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000134101","role":"authenticated","app_metadata":{"user_role":"director","tenant_id":"00000000-0000-0000-0000-000000134001"}}';
SELECT throws_ok(
  $$SELECT public.set_tenant_modules('{"compliance":false}'::jsonb)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts the module toggle'
);
RESET ROLE;
SELECT is(
  (SELECT features FROM public.tenant_settings
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'),
  '{"ai_enabled":true,"web_modules":{"benchmarks":false,"custom":"keep","duty_hours":false}}'::jsonb,
  'failed audit insert rolls the module changes back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000134001'
     AND action = 'tenant_modules_update'),
  1,
  'failed audit insert leaves no extra tenant_modules_update row'
);

DROP TRIGGER s1_34_reject_audit_trigger ON public.audit_logs;
DROP FUNCTION public.s1_34_reject_audit();

SELECT * FROM finish();
ROLLBACK;
