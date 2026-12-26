-- S5-L27 — platform tenant lifecycle changes are atomic and audited in
-- platform_audit_logs. Only active platform operators may execute the RPC;
-- stale expectation conflicts and audit failures roll the change back.
BEGIN;
SELECT plan(19);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f5d01', '00000000-0000-0000-0000-000000000000', 's5-tenant-status-operator@example.com'),
  ('00000000-0000-0000-0000-0000000f5d02', '00000000-0000-0000-0000-000000000000', 's5-tenant-status-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f5d01', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

DELETE FROM public.platform_audit_logs
WHERE actor_user_id IN (
  '00000000-0000-0000-0000-0000000f5d01',
  '00000000-0000-0000-0000-0000000f5d02'
)
OR resource_id IN (
  '00000000-0000-0000-0000-0000000f5d10',
  '00000000-0000-0000-0000-0000000f5d11'
);

INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt, status)
VALUES
  ('00000000-0000-0000-0000-0000000f5d10', 'S5 Status Tenant', 's5-status-tenant', 'institution', encode(gen_random_bytes(32), 'hex'), 'active'),
  ('00000000-0000-0000-0000-0000000f5d11', 'S5 Rollback Tenant', 's5-rollback-tenant', 'institution', encode(gen_random_bytes(32), 'hex'), 'active')
ON CONFLICT (id) DO UPDATE
  SET status = 'active', status_reason = NULL, status_changed_at = NULL;

CREATE TEMP TABLE s5_12_ref ON COMMIT DROP AS
SELECT updated_at AS t1_updated_at
FROM public.tenants
WHERE id = '00000000-0000-0000-0000-0000000f5d10';
GRANT SELECT ON s5_12_ref TO authenticated;

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.set_tenant_lifecycle_status(uuid,text,text,timestamptz,boolean)', 'EXECUTE'),
  false,
  'anon cannot execute set_tenant_lifecycle_status'
);
SELECT is(
  has_function_privilege('authenticated', 'public.set_tenant_lifecycle_status(uuid,text,text,timestamptz,boolean)', 'EXECUTE'),
  true,
  'authenticated can execute set_tenant_lifecycle_status'
);

-- 3-5. A signed-in user without an active platform admin row is refused
-- without touching the tenant or the audit trail.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5d02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.set_tenant_lifecycle_status('00000000-0000-0000-0000-0000000f5d10', 'suspended', 'hijack', NULL, FALSE)$$,
  '42501',
  NULL,
  'non-operator cannot change tenant status'
);
RESET ROLE;

SELECT is(
  (SELECT status FROM public.tenants WHERE id = '00000000-0000-0000-0000-0000000f5d10'),
  'active',
  'refused non-operator leaves the tenant active'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE resource_id = '00000000-0000-0000-0000-0000000f5d10'),
  0,
  'refused non-operator writes no audit row'
);

-- 6-10. Validation and optimistic concurrency reject before mutating.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5d01","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.set_tenant_lifecycle_status('00000000-0000-0000-0000-0000000f5d10', 'deleted', 'bad', NULL, FALSE)$$,
  '22023',
  NULL,
  'unknown status is rejected'
);
SELECT throws_ok(
  $$SELECT public.set_tenant_lifecycle_status('00000000-0000-0000-0000-0000000000ff', 'suspended', 'missing', NULL, FALSE)$$,
  'P0002',
  NULL,
  'unknown tenant is rejected'
);
SELECT throws_ok(
  $$SELECT public.set_tenant_lifecycle_status('00000000-0000-0000-0000-0000000f5d10', 'suspended', 'stale', '2000-01-01T00:00:00Z'::timestamptz, TRUE)$$,
  'P0003',
  NULL,
  'stale expected_updated_at is rejected'
);
RESET ROLE;

SELECT is(
  (SELECT status FROM public.tenants WHERE id = '00000000-0000-0000-0000-0000000f5d10'),
  'active',
  'stale conflict leaves the tenant active'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE resource_id = '00000000-0000-0000-0000-0000000f5d10'),
  0,
  'stale conflict writes no audit row'
);

-- 11-14. Active operator suspends the tenant; the change and its platform
-- audit row commit together with before/after snapshots.
SET LOCAL ROLE authenticated;
SELECT is(
  (public.set_tenant_lifecycle_status(
    '00000000-0000-0000-0000-0000000f5d10',
    'suspended',
    '  nonpayment  ',
    (SELECT t1_updated_at FROM s5_12_ref),
    TRUE
  ) ->> 'status'),
  'suspended',
  'active operator suspends a tenant through the RPC'
);
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.tenants
   WHERE id = '00000000-0000-0000-0000-0000000f5d10'
     AND status = 'suspended'
     AND status_reason = 'nonpayment'
     AND status_changed_at IS NOT NULL),
  1,
  'tenant row is updated with trimmed reason and change timestamp'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'tenant_status_change'
     AND resource_type = 'tenants'
     AND resource_id = '00000000-0000-0000-0000-0000000f5d10'
     AND actor_user_id = '00000000-0000-0000-0000-0000000f5d01'
     AND before_state->>'status' = 'active'
     AND after_state->>'status' = 'suspended'
     AND metadata->>'reason' = 'nonpayment'
     AND metadata->>'slug' = 's5-status-tenant'),
  1,
  'suspension writes one platform audit row with actor, states, reason and slug'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE resource_id = '00000000-0000-0000-0000-0000000f5d10'
     AND before_state->'status_reason' = 'null'::jsonb
     AND after_state->>'status_reason' = 'nonpayment'
     AND after_state->>'status_changed_at' IS NOT NULL),
  1,
  'audit snapshots capture previous and new status details'
);

-- 15. Oversized reasons are rejected inside the RPC.
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.set_tenant_lifecycle_status('00000000-0000-0000-0000-0000000f5d10', 'archived', repeat('x', 301), NULL, FALSE)$$,
  '22023',
  NULL,
  'reason longer than 300 characters is rejected'
);

-- 16-17. Reactivating writes a second audit row and clears the reason.
SELECT is(
  (public.set_tenant_lifecycle_status(
    '00000000-0000-0000-0000-0000000f5d10',
    'active',
    NULL,
    NULL,
    FALSE
  ) ->> 'status'),
  'active',
  'active operator reactivates the tenant'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE resource_id = '00000000-0000-0000-0000-0000000f5d10'
     AND before_state->>'status' = 'suspended'
     AND after_state->>'status' = 'active'
     AND after_state->'status_reason' = 'null'::jsonb
     AND metadata->'reason' = 'null'::jsonb),
  1,
  'reactivation writes a second audit row and clears the reason'
);

-- 18. Audit failure rolls the tenant update back (fail closed).
CREATE OR REPLACE FUNCTION public.s5_12_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.resource_id = '00000000-0000-0000-0000-0000000f5d11' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s5_12_reject_audit_trigger
  BEFORE INSERT ON public.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s5_12_reject_audit();

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.set_tenant_lifecycle_status('00000000-0000-0000-0000-0000000f5d11', 'suspended', 'atomicity', NULL, FALSE)$$,
  'P0001',
  'audit write failed',
  'audit insert failure aborts the lifecycle change'
);
RESET ROLE;

SELECT ok(
  (SELECT status = 'active' FROM public.tenants WHERE id = '00000000-0000-0000-0000-0000000f5d11')
  AND NOT EXISTS (
    SELECT 1 FROM public.platform_audit_logs
    WHERE resource_id = '00000000-0000-0000-0000-0000000f5d11'
  ),
  'failed audit insert leaves the tenant unchanged and unlogged'
);

DROP TRIGGER s5_12_reject_audit_trigger ON public.platform_audit_logs;
DROP FUNCTION public.s5_12_reject_audit();

SELECT * FROM finish();
ROLLBACK;
