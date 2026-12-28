-- S1-L32 — institution rename updates the tenant and writes the
-- tenant_settings_update audit row atomically. Only active tenant admins
-- may execute the RPC; validation, stale expectations, inactive tenants and
-- audit failures leave the tenant name untouched.
BEGIN;
SELECT plan(21);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000132101', '00000000-0000-0000-0000-000000000000', 's1-tr-director@example.com'),
  ('00000000-0000-0000-0000-000000132102', '00000000-0000-0000-0000-000000000000', 's1-tr-resident@example.com'),
  ('00000000-0000-0000-0000-000000132103', '00000000-0000-0000-0000-000000000000', 's1-tr-suspended@example.com')
ON CONFLICT (id) DO NOTHING;

-- Director profiles require an enrolled MFA factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-000000132101', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-000000132103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-000000132001', 'S1 L32 Hospital', 's1-l32-hospital', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-000000132002', 'S1 L32 Suspended', 's1-l32-suspended', 'institution', encode(gen_random_bytes(32), 'hex'), 'suspended')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status;

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000132101',
  '00000000-0000-0000-0000-000000132102',
  '00000000-0000-0000-0000-000000132103');

INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000132201', '00000000-0000-0000-0000-000000132001', '00000000-0000-0000-0000-000000132101', 'director', 'S1 TR Director', 'active'),
  ('00000000-0000-0000-0000-000000132202', '00000000-0000-0000-0000-000000132001', '00000000-0000-0000-0000-000000132102', 'resident', 'S1 TR Resident', 'active'),
  ('00000000-0000-0000-0000-000000132203', '00000000-0000-0000-0000-000000132002', '00000000-0000-0000-0000-000000132103', 'director', 'S1 TR Suspended', 'active');

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active tenant-admin authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.rename_tenant_institution(text,text,boolean)', 'EXECUTE'),
  false,
  'anon cannot execute rename_tenant_institution'
);
SELECT is(
  has_function_privilege('authenticated', 'public.rename_tenant_institution(text,text,boolean)', 'EXECUTE'),
  true,
  'authenticated can execute rename_tenant_institution'
);

-- 3-6. A signed-in resident cannot rename the institution; name and audit
-- trail stay untouched.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000132102","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution('Hijacked Hospital', 'S1 L32 Hospital', TRUE)$$,
  '42501',
  NULL,
  'resident cannot rename the institution'
);
RESET ROLE;

SELECT is(
  (SELECT name FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000132001'),
  'S1 L32 Hospital',
  'refused resident leaves the tenant name unchanged'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000132001'
     AND action = 'tenant_settings_update'),
  0,
  'refused resident writes no tenant_settings_update audit row'
);

-- 7-10. A director of a suspended tenant is refused and cannot rename.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000132103","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution('Suspended Rename', 'S1 L32 Suspended', TRUE)$$,
  '42501',
  NULL,
  'director of a suspended tenant cannot rename it'
);
RESET ROLE;

SELECT is(
  (SELECT name FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000132002'),
  'S1 L32 Suspended',
  'refused suspended tenant rename leaves the name unchanged'
);

-- 11-15. Validation and stale expectations reject before mutating.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000132101","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution('x', 'S1 L32 Hospital', TRUE)$$,
  '22023',
  NULL,
  'name shorter than 2 characters is rejected'
);
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution('Line
Break', 'S1 L32 Hospital', TRUE)$$,
  '22023',
  NULL,
  'control characters in the name are rejected'
);
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution(repeat('a', 121), 'S1 L32 Hospital', TRUE)$$,
  '22023',
  NULL,
  'name longer than 120 characters is rejected'
);
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution('Stale Rename', 'Old Name', TRUE)$$,
  'P0003',
  NULL,
  'stale expected name is rejected'
);
RESET ROLE;
SELECT is(
  (SELECT name FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000132001'),
  'S1 L32 Hospital',
  'rejected calls leave the tenant name unchanged'
);

-- 16-19. Active director renames the tenant; the row and the before/after
-- audit entry commit together with a normalised name.
SET LOCAL ROLE authenticated;
SELECT is(
  (public.rename_tenant_institution('  S1 L32   Renamed  ', 'S1 L32 Hospital', TRUE) ->> 'name'),
  'S1 L32 Renamed',
  'active director renames the institution through the RPC'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.tenants
   WHERE id = '00000000-0000-0000-0000-000000132001'
     AND name = 'S1 L32 Renamed'),
  1,
  'tenant row stores the normalised name'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000132001'
     AND action = 'tenant_settings_update'
     AND user_id = '00000000-0000-0000-0000-000000132101'
     AND resource_type = 'tenant'
     AND resource_id = '00000000-0000-0000-0000-000000132001'
     AND changes = '{"before":{"name":"S1 L32 Hospital"},"after":{"name":"S1 L32 Renamed"}}'::jsonb),
  1,
  'rename writes one before/after tenant_settings_update audit row with the actor'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000132001'
     AND action = 'tenant_settings_update'),
  1,
  'rename writes exactly one tenant_settings_update row'
);

-- 20-21. Renaming to the same name is a no-op and writes no new audit row.
SET LOCAL ROLE authenticated;
SELECT is(
  (public.rename_tenant_institution('S1 L32 Renamed', 'S1 L32 Renamed', TRUE) ->> 'unchanged'),
  'true',
  'unchanged rename reports unchanged'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000132001'
     AND action = 'tenant_settings_update'),
  1,
  'unchanged rename writes no additional audit row'
);

-- 22-24. Audit insert failure rolls the rename back (fail closed).
CREATE OR REPLACE FUNCTION public.s1_04_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'tenant_settings_update'
     AND NEW.changes->'after'->>'name' = 'S1 L32 Rollback' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s1_04_reject_audit_trigger
  BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s1_04_reject_audit();

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.rename_tenant_institution('S1 L32 Rollback', 'S1 L32 Renamed', TRUE)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts the institution rename'
);
RESET ROLE;

SELECT is(
  (SELECT name FROM public.tenants WHERE id = '00000000-0000-0000-0000-000000132001'),
  'S1 L32 Renamed',
  'failed audit insert rolls the tenant name back'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs
   WHERE tenant_id = '00000000-0000-0000-0000-000000132001'
     AND action = 'tenant_settings_update'),
  1,
  'failed audit insert leaves no extra tenant_settings_update row'
);

DROP TRIGGER s1_04_reject_audit_trigger ON public.audit_logs;
DROP FUNCTION public.s1_04_reject_audit();

SELECT * FROM finish();
ROLLBACK;
