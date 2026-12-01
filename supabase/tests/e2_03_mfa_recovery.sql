-- E2 loop 5: MFA recovery codes.
--
-- One-time codes are stored as HMAC-SHA256(code, pepper) in a deny-all table.
-- Issuing replaces any unused set for the caller; consuming marks one used,
-- bumps the caller's auth_epoch and returns true. A code from another user is
-- denied, and authenticated cannot read the table directly.
BEGIN;
SELECT plan(7);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000e2a1', '00000000-0000-0000-0000-000000000000', 'e2-mfa-a@example.com'),
  ('00000000-0000-0000-0000-00000000e2a2', '00000000-0000-0000-0000-000000000000', 'e2-mfa-b@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000e2b1', 'E2 MFA', 'e2-mfa', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

-- A verified factor is needed for the profile trigger; recovery itself does
-- not touch the factor (the app removes it through GoTrue).
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) VALUES
  ('00000000-0000-0000-0000-00000000e2d1', '00000000-0000-0000-0000-00000000e2a1', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(20), 'base64')),
  ('00000000-0000-0000-0000-00000000e2d2', '00000000-0000-0000-0000-00000000e2a2', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(20), 'base64'))
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-00000000e2a1', '00000000-0000-0000-0000-00000000e2a2');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000e2c1', '00000000-0000-0000-0000-00000000e2b1', '00000000-0000-0000-0000-00000000e2a1', 'director', 'MFA A', 'active'),
  ('00000000-0000-0000-0000-00000000e2c2', '00000000-0000-0000-0000-00000000e2b1', '00000000-0000-0000-0000-00000000e2a2', 'director', 'MFA B', 'active');

-- As user A: issue ten codes.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a1","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director","aal":"aal2"}}';

SELECT is(jsonb_array_length(public.issue_mfa_recovery_codes()), 10, 'issuing returns ten codes');

-- Capture the first code for the consume tests.
SELECT set_config('test.e2_code', (public.issue_mfa_recovery_codes()->>0), false);
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a1","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director","aal":"aal2"}}';
SELECT is(public.consume_mfa_recovery_code(current_setting('test.e2_code')), true, 'the owner can consume a code once');
SELECT is(public.consume_mfa_recovery_code(current_setting('test.e2_code')), false, 'the same code cannot be used twice');
SELECT is((SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000e2c1'), 1, 'consuming a code bumps the owner auth_epoch');

-- User B cannot consume A's remaining code.
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a2","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director","aal":"aal2"}}';
SELECT set_config('test.e2_code_b', (public.issue_mfa_recovery_codes()->>0), false);
SELECT is(public.consume_mfa_recovery_code(current_setting('test.e2_code')), false, 'another user cannot consume A''s code');
SELECT is(public.consume_mfa_recovery_code(current_setting('test.e2_code_b')), true, 'B can consume B''s own code');

-- The table is not directly readable.
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a1","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director","aal":"aal2"}}';
SELECT throws_ok('SELECT count(*) FROM public.mfa_recovery_codes', '42501', NULL, 'authenticated cannot select recovery codes');

ROLLBACK;
