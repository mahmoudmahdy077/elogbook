-- E2/SKILLS25: recovery codes must only be minted from an AAL2 session.
--
-- A stolen password session (AAL1) could call issue_mfa_recovery_codes(),
-- receive ten codes, and use one to remove every MFA factor. Issuance now
-- requires the JWT `aal` claim to be aal2 and a verified factor to exist;
-- consumption stays available at AAL1 because that is the lost-factor path.
BEGIN;
SELECT plan(4);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000e2a1', '00000000-0000-0000-0000-000000000000', 'e2-aal2-a@example.com'),
  ('00000000-0000-0000-0000-00000000e2a2', '00000000-0000-0000-0000-000000000000', 'e2-aal2-b@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000e2b1', 'E2 AAL2', 'e2-aal2', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

-- Both profiles are privileged; the trigger needs a factor at insert time.
-- B's factor is removed afterwards so it can test AAL2 without a factor.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) VALUES
  ('00000000-0000-0000-0000-00000000e2d1', '00000000-0000-0000-0000-00000000e2a1', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(20), 'base64')),
  ('00000000-0000-0000-0000-00000000e2d2', '00000000-0000-0000-0000-00000000e2a2', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(20), 'base64'))
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-00000000e2a1', '00000000-0000-0000-0000-00000000e2a2');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000e2c1', '00000000-0000-0000-0000-00000000e2b1', '00000000-0000-0000-0000-00000000e2a1', 'director', 'AAL2 A', 'active'),
  ('00000000-0000-0000-0000-00000000e2c2', '00000000-0000-0000-0000-00000000e2b1', '00000000-0000-0000-0000-00000000e2a2', 'director', 'AAL2 B', 'active');
DELETE FROM auth.mfa_factors WHERE id = '00000000-0000-0000-0000-00000000e2d2';

-- AAL1 with a verified factor: issuance is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a1","role":"authenticated","aal":"aal1","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director"}}';
SELECT throws_ok('SELECT public.issue_mfa_recovery_codes()', '42501', NULL, 'AAL1 cannot mint recovery codes');

-- AAL2 without a verified factor: still refused (this account has none).
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a2","role":"authenticated","aal":"aal2","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director"}}';
SELECT throws_ok('SELECT public.issue_mfa_recovery_codes()', '42501', NULL, 'AAL2 without a factor cannot mint recovery codes');

-- AAL2 with a verified factor: ten codes.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a1","role":"authenticated","aal":"aal2","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director"}}';
SELECT is(jsonb_array_length(public.issue_mfa_recovery_codes()), 10, 'AAL2 with a factor receives ten codes');

-- Consumption stays available at AAL1 (the lost-factor path) with a real code.
SELECT set_config('test.e2_aal2_code', (public.issue_mfa_recovery_codes()->>0), false);
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2a1","role":"authenticated","aal":"aal1","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2b1","user_role":"director"}}';
SELECT is(public.consume_mfa_recovery_code(current_setting('test.e2_aal2_code')), true, 'AAL1 can still consume a code');

ROLLBACK;
