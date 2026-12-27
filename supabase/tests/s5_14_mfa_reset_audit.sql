-- S5-L29 — platform MFA reset completes atomically with its platform and
-- tenant audit rows. Only active platform operators may execute the RPC;
-- validation, missing-profile and audit failures leave the auth epoch and
-- audit tables unchanged.
BEGIN;
SELECT plan(20);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES (
  '00000000-0000-0000-0000-0000000f6a01',
  'S5 MFA Reset Tenant',
  's5-mfa-reset-tenant',
  'institution',
  'salt-s5-mfa-reset'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f6b01', '00000000-0000-0000-0000-000000000000', 's5-mfa-operator@example.com'),
  ('00000000-0000-0000-0000-0000000f6b02', '00000000-0000-0000-0000-000000000000', 's5-mfa-outsider@example.com'),
  ('00000000-0000-0000-0000-0000000f6b03', '00000000-0000-0000-0000-000000000000', 's5-mfa-target@example.com')
ON CONFLICT (id) DO NOTHING;

-- The MFA trigger requires verified factors before inserting admin profiles.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000f6b01', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-0000000f6b01',
  '00000000-0000-0000-0000-0000000f6b02',
  '00000000-0000-0000-0000-0000000f6b03'
);
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-0000000f6c01', '00000000-0000-0000-0000-0000000f6a01', '00000000-0000-0000-0000-0000000f6b01', 'admin', 'S5 MFA Operator', 'active'),
  ('00000000-0000-0000-0000-0000000f6c02', '00000000-0000-0000-0000-0000000f6a01', '00000000-0000-0000-0000-0000000f6b02', 'resident', 'S5 MFA Outsider', 'active'),
  ('00000000-0000-0000-0000-0000000f6c03', '00000000-0000-0000-0000-0000000f6a01', '00000000-0000-0000-0000-0000000f6b03', 'resident', 'S5 MFA Target', 'active');

INSERT INTO platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f6b01', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.complete_platform_mfa_reset(uuid,integer,text)', 'EXECUTE'),
  false,
  'anon cannot execute complete_platform_mfa_reset'
);
SELECT is(
  has_function_privilege('authenticated', 'public.complete_platform_mfa_reset(uuid,integer,text)', 'EXECUTE'),
  true,
  'authenticated can execute complete_platform_mfa_reset'
);

-- 3-5. A signed-in user without an active platform admin row is refused
-- without bumping the target epoch or writing audit rows.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f6b02","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f6a01","user_role":"resident"}}';
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', 2, 'lost phone')$$,
  '42501',
  NULL,
  'non-operator cannot complete an MFA reset'
);
RESET ROLE;
SELECT is(
  (SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000f6c03'),
  0,
  'refused non-operator leaves the target auth epoch unchanged'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'mfa_factor_reset'
     AND resource_id = '00000000-0000-0000-0000-0000000f6c03'),
  0,
  'refused non-operator writes no platform audit row'
);

-- 6-11. Validation and missing-profile checks reject before touching state.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f6b01","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000f6a01","user_role":"admin"}}';
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', 2, 'no')$$,
  '22023',
  NULL,
  'reason shorter than 3 characters is rejected'
);
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', 2, repeat('x', 301))$$,
  '22023',
  NULL,
  'reason longer than 300 characters is rejected'
);
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', -1, 'lost phone')$$,
  '22023',
  NULL,
  'negative factors_removed is rejected'
);
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', 101, 'lost phone')$$,
  '22023',
  NULL,
  'factors_removed above 100 is rejected'
);
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c09', 2, 'lost phone')$$,
  'P0002',
  'User not found',
  'unknown profile returns not found'
);
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset(NULL, 2, 'lost phone')$$,
  '22023',
  NULL,
  'missing profile id is rejected'
);
RESET ROLE;

-- 12-16. Active operator completes the reset; epoch, auth metadata and both
-- audit rows are written together.
SET LOCAL ROLE authenticated;
SELECT is(
  public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', 2, '  lost phone  '),
  '{"factors_removed":2,"reenroll":true,"auth_epoch":1}'::jsonb,
  'active operator completes the reset through the RPC'
);
RESET ROLE;

SELECT is(
  (SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000f6c03'),
  1,
  'profile auth epoch is bumped'
);
SELECT is(
  (SELECT (raw_app_meta_data->>'auth_epoch')::int FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000f6b03'),
  1,
  'JWT app metadata auth epoch is bumped'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs pa
   WHERE pa.action = 'mfa_factor_reset'
     AND pa.resource_type = 'profiles'
     AND pa.resource_id = '00000000-0000-0000-0000-0000000f6c03'
     AND pa.actor_user_id = '00000000-0000-0000-0000-0000000f6b01'
     AND pa.before_state->>'role' = 'resident'
     AND pa.before_state->>'auth_epoch' = '0'
     AND pa.after_state->>'factors_removed' = '2'
     AND pa.after_state->>'reenroll' = 'true'
     AND pa.after_state->>'auth_epoch' = '1'
     AND pa.metadata->>'reason' = 'lost phone'
     AND pa.metadata->>'tenant_id' = '00000000-0000-0000-0000-0000000f6a01'
     AND pa.metadata->>'target_user_id' = '00000000-0000-0000-0000-0000000f6b03'
     AND pa.metadata->>'target_role' = 'resident'),
  1,
  'reset writes one platform audit row with actor, before/after state and reason metadata'
);
SELECT is(
  (SELECT count(*)::int FROM public.audit_logs al
   WHERE al.tenant_id = '00000000-0000-0000-0000-0000000f6a01'
     AND al.action = 'mfa_factor_reset'
     AND al.user_id = '00000000-0000-0000-0000-0000000f6b01'
     AND al.resource_type = 'profiles'
     AND al.resource_id = '00000000-0000-0000-0000-0000000f6c03'
     AND al.changes->>'reason' = 'lost phone'
     AND al.changes->>'factors_removed' = '2'
     AND al.changes->>'target_role' = 'resident'),
  1,
  'reset writes the tenant audit row in the same transaction'
);

-- 17-20. Platform audit failure rolls the epoch bump and tenant audit row back
-- (fail closed).
CREATE OR REPLACE FUNCTION public.s5_14_reject_audit() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.action = 'mfa_factor_reset'
     AND NEW.metadata->>'reason' = 'rollback test' THEN
    RAISE EXCEPTION 'audit write failed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER s5_14_reject_audit_trigger
  BEFORE INSERT ON public.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.s5_14_reject_audit();

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.complete_platform_mfa_reset('00000000-0000-0000-0000-0000000f6c03', 1, 'rollback test')$$,
  'P0001',
  'audit write failed',
  'platform audit insert failure aborts the reset'
);
RESET ROLE;

SELECT is(
  (SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000f6c03'),
  1,
  'failed platform audit insert leaves the profile auth epoch unchanged'
);
SELECT is(
  (SELECT (raw_app_meta_data->>'auth_epoch')::int FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000f6b03'),
  1,
  'failed platform audit insert leaves the JWT auth epoch unchanged'
);
SELECT ok(
  NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE resource_id = '00000000-0000-0000-0000-0000000f6c03'
      AND changes->>'reason' = 'rollback test'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.platform_audit_logs
    WHERE resource_id = '00000000-0000-0000-0000-0000000f6c03'
      AND metadata->>'reason' = 'rollback test'
  ),
  'failed platform audit insert rolls back the tenant audit row too'
);

DROP TRIGGER s5_14_reject_audit_trigger ON public.platform_audit_logs;
DROP FUNCTION public.s5_14_reject_audit();

SELECT * FROM finish();
ROLLBACK;
