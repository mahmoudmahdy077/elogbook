-- S5-L28 — platform tenant creation is atomic and audited in
-- platform_audit_logs. Only active platform operators may execute the RPC;
-- validation, duplicate-slug and audit failures leave no tenant behind.
BEGIN;
SELECT plan(20);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f5e01', '00000000-0000-0000-0000-000000000000', 's5-tenant-create-operator@example.com'),
  ('00000000-0000-0000-0000-0000000f5e02', '00000000-0000-0000-0000-000000000000', 's5-tenant-create-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f5e01', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.create_platform_tenant(text,text,text)', 'EXECUTE'),
  false,
  'anon cannot execute create_platform_tenant'
);
SELECT is(
  has_function_privilege('authenticated', 'public.create_platform_tenant(text,text,text)', 'EXECUTE'),
  true,
  'authenticated can execute create_platform_tenant'
);

-- 3-5. A signed-in user without an active platform admin row is refused
-- without creating a tenant or a platform audit row.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5e02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Hijack', 's5-l28-hijack', 'institution')$$,
  '42501',
  NULL,
  'non-operator cannot create a tenant'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.tenants WHERE slug = 's5-l28-hijack'),
  0,
  'refused non-operator creates no tenant'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'tenant_created' AND metadata->>'slug' = 's5-l28-hijack'),
  0,
  'refused non-operator writes no platform audit row'
);

-- 6-11. Validation rejects bad input before inserting anything.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5e01","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('x', 's5-l28-short-name', 'institution')$$,
  '22023',
  NULL,
  'name shorter than 2 characters is rejected'
);
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Bad Slug', 'Bad Slug!', 'institution')$$,
  '22023',
  NULL,
  'invalid slug is rejected'
);
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Reserved', 'platform', 'institution')$$,
  '22023',
  NULL,
  'reserved platform slug is rejected'
);
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Global', 'global-community', 'institution')$$,
  '22023',
  NULL,
  'reserved global-community slug is rejected'
);
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Bad Type', 's5-l28-bad-type', 'hospital')$$,
  '22023',
  NULL,
  'unknown tenant type is rejected'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.tenants
   WHERE slug IN ('s5-l28-short-name', 's5-l28-bad-type', 's5-l28-bad-slug')),
  0,
  'validation failures write no tenant'
);

-- 12-15. Active operator creates a tenant; the row and both audit entries
-- commit together with normalised values.
SET LOCAL ROLE authenticated;
SELECT is(
  (public.create_platform_tenant('  S5 L28 Hospital  ', '  S5-L28-Created ', 'institution') ->> 'slug'),
  's5-l28-created',
  'active operator creates a tenant through the RPC'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.tenants
   WHERE slug = 's5-l28-created'
     AND name = 'S5 L28 Hospital'
     AND tenant_type = 'institution'
     AND status = 'active'
     AND status_reason IS NULL
     AND settings = '{}'::jsonb
     AND length(mrn_hash_salt) = 64),
  1,
  'tenant row stores trimmed name, normalised slug, type, active status and a generated salt'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs pa
   JOIN public.tenants t ON t.id::text = pa.resource_id
   WHERE pa.action = 'tenant_created'
     AND pa.resource_type = 'tenants'
     AND pa.actor_user_id = '00000000-0000-0000-0000-0000000f5e01'
     AND pa.before_state IS NULL
     AND pa.after_state->>'name' = 'S5 L28 Hospital'
     AND pa.after_state->>'slug' = 's5-l28-created'
     AND pa.after_state->>'tenant_type' = 'institution'
     AND pa.after_state->>'status' = 'active'
     AND pa.metadata->>'slug' = 's5-l28-created'
     AND t.slug = 's5-l28-created'),
  1,
  'creation writes one platform audit row with actor, before NULL and after snapshot'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs al
   JOIN public.tenants t ON t.id = al.tenant_id
   WHERE t.slug = 's5-l28-created'
     AND al.action = 'create_tenant'
     AND al.user_id = '00000000-0000-0000-0000-0000000f5e01'
     AND al.resource_type = 'tenants'
     AND al.resource_id = t.id
     AND al.changes->>'slug' = 's5-l28-created'
     AND al.changes->>'name' = 'S5 L28 Hospital'),
  1,
  'creation writes the tenant audit create_tenant row in the same transaction'
);

-- 16-18. Duplicate slugs are rejected atomically without extra rows.
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Duplicate', 's5-l28-created', 'institution')$$,
  '23505',
  'slug_taken',
  'duplicate slug is rejected'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'tenant_created' AND metadata->>'slug' = 's5-l28-created'),
  1,
  'rejected duplicate writes no additional platform audit row'
);
SELECT is(
  (SELECT count(*)::int FROM public.tenants WHERE slug = 's5-l28-created'),
  1,
  'rejected duplicate leaves a single tenant'
);

-- 19-20. Platform audit failure rolls tenant creation (and tenant audit row)
-- back (fail closed).
CREATE OR REPLACE FUNCTION public.s5_13_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'tenant_created' AND NEW.after_state->>'slug' = 's5-l28-rollback' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s5_13_reject_audit_trigger
  BEFORE INSERT ON public.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s5_13_reject_audit();

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.create_platform_tenant('S5 L28 Rollback', 's5-l28-rollback', 'individual')$$,
  'P0001',
  'audit write failed',
  'platform audit insert failure aborts tenant creation'
);
RESET ROLE;

SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.tenants WHERE slug = 's5-l28-rollback')
  AND NOT EXISTS (
    SELECT 1 FROM public.platform_audit_logs
    WHERE metadata->>'slug' = 's5-l28-rollback'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE changes->>'slug' = 's5-l28-rollback'
  ),
  'failed platform audit insert rolls back the tenant and tenant audit rows'
);

DROP TRIGGER s5_13_reject_audit_trigger ON public.platform_audit_logs;
DROP FUNCTION public.s5_13_reject_audit();

SELECT * FROM finish();
ROLLBACK;
