-- S5-L6 — platform operator registry administration: only active platform
-- operators can grant or change operator status; the last active operator
-- cannot be removed; every change writes platform_audit_logs in the same
-- transaction.
BEGIN;
SELECT plan(14);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES (
  '00000000-0000-0000-0000-0000000e6a01',
  'S5 Operator Tenant',
  's5-operator-tenant',
  'institution',
  'salt-s5-operator'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000e6b01', '00000000-0000-0000-0000-000000000000', 's5-op-admin@example.com'),
  ('00000000-0000-0000-0000-0000000e6b02', '00000000-0000-0000-0000-000000000000', 's5-op-operator@example.com'),
  ('00000000-0000-0000-0000-0000000e6b03', '00000000-0000-0000-0000-000000000000', 's5-op-target@example.com')
ON CONFLICT (id) DO NOTHING;

-- The MFA trigger requires verified factors before inserting admin profiles.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000e6b01', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex')),
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000e6b02', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-0000000e6b01',
  '00000000-0000-0000-0000-0000000e6b02',
  '00000000-0000-0000-0000-0000000e6b03'
);
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-0000000e6c01', '00000000-0000-0000-0000-0000000e6a01', '00000000-0000-0000-0000-0000000e6b01', 'admin', 'S5 Tenant Admin', 'active'),
  ('00000000-0000-0000-0000-0000000e6c02', '00000000-0000-0000-0000-0000000e6a01', '00000000-0000-0000-0000-0000000e6b02', 'admin', 'S5 Active Operator', 'active'),
  ('00000000-0000-0000-0000-0000000e6c03', '00000000-0000-0000-0000-0000000e6a01', '00000000-0000-0000-0000-0000000e6b03', 'resident', 'S5 Target User', 'active');

INSERT INTO platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000e6b02', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

-- 1-2. Function privileges: never anon, allowed for authenticated (RPC
-- itself enforces active-operator authority).
SELECT is(
  has_function_privilege('anon', 'public.grant_platform_admin(uuid,text)', 'EXECUTE'),
  false,
  'anon cannot execute grant_platform_admin'
);
SELECT is(
  has_function_privilege('authenticated', 'public.grant_platform_admin(uuid,text)', 'EXECUTE'),
  true,
  'authenticated can execute grant_platform_admin'
);

-- 3-4. A tenant-level admin without an active registry row is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000e6b01","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000e6a01","user_role":"admin"}}';

SELECT throws_ok(
  $$SELECT public.grant_platform_admin('00000000-0000-0000-0000-0000000e6b03', 'self-promotion')$$,
  '42501',
  NULL,
  'non-operator cannot grant platform access'
);
SELECT throws_ok(
  $$SELECT public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b02', 'revoked', 'takeover')$$,
  '42501',
  NULL,
  'non-operator cannot change operator status'
);

-- 5-6. Active operator grants target and writes the audit row.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000e6b02","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000e6a01","user_role":"admin"}}';

SELECT is(
  (public.grant_platform_admin('00000000-0000-0000-0000-0000000e6b03', 'cover shift')->>'status'),
  'active',
  'active operator grants platform access'
);
-- Audit rows are read back as the test owner (postgres) because the table
-- is intentionally denied to authenticated/anon.
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_admin_grant'
     AND resource_type = 'platform_admin'
     AND resource_id = '00000000-0000-0000-0000-0000000e6b03'
     AND actor_user_id = '00000000-0000-0000-0000-0000000e6b02'),
  1,
  'grant writes one platform audit row with the actor'
);
SET LOCAL ROLE authenticated;

-- 7. Unknown statuses are rejected.
SELECT throws_ok(
  $$SELECT public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b03', 'deleted', 'bad')$$,
  '22023',
  NULL,
  'status must be active, suspended or revoked'
);

-- 8-9. Suspending another operator works and is audited.
SELECT is(
  (public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b03', 'suspended', 'leave')->>'status'),
  'suspended',
  'operator can suspend another operator'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_admin_status'
     AND resource_id = '00000000-0000-0000-0000-0000000e6b03'
     AND before_state->>'status' = 'active'
     AND after_state->>'status' = 'suspended'),
  1,
  'status change writes before/after audit state'
);
SET LOCAL ROLE authenticated;

-- 10. With only one active operator left, self-revocation is refused.
SELECT throws_ok(
  $$SELECT public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b02', 'revoked', 'handover')$$,
  '42501',
  'cannot remove the last active platform administrator',
  'last active operator cannot be revoked'
);
RESET ROLE;
SELECT is(
  (SELECT status FROM public.platform_admins WHERE user_id = '00000000-0000-0000-0000-0000000e6b02'),
  'active',
  'last active operator row is unchanged after refusal'
);
SET LOCAL ROLE authenticated;

-- 12. Missing operators return not found.
SELECT throws_ok(
  $$SELECT public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b09', 'active', 'none')$$,
  'P0002',
  NULL,
  'changing an unknown operator returns not found'
);

-- 13. Reactivation and handover revocation succeed once another operator is active.
SELECT is(
  (public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b03', 'active', 'back')->>'status'),
  'active',
  'operator can reactivate another operator'
);
SELECT is(
  (public.set_platform_admin_status('00000000-0000-0000-0000-0000000e6b02', 'revoked', 'handover')->>'status'),
  'revoked',
  'operator can revoke self when another active operator remains'
);

RESET ROLE;
ROLLBACK;
