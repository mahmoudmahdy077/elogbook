-- p3_06 — a device push token follows the account using the device.
--
-- The 20260812160000 policy scopes push_tokens to user_id = auth.uid(), which
-- stops account A from writing account B's token. The same policy also blocks
-- the next account on the same phone from replacing the token row: the Expo
-- token is per install, not per account, so B's upsert conflicts with A's row
-- and the UPDATE policy denies it. register_push_token() is the one write path
-- that may move a token to the caller after checking an active membership.
BEGIN;
SELECT plan(7);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-000000000191', 'Handover Tenant', 'handover-tenant', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email)
VALUES
  ('00000000-0000-0000-0000-000000000191', '00000000-0000-0000-0000-000000000000', 'handover-a@example.com'),
  ('00000000-0000-0000-0000-000000000192', '00000000-0000-0000-0000-000000000000', 'handover-b@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000000191',
  '00000000-0000-0000-0000-000000000192'
);
INSERT INTO profiles (id, tenant_id, user_id, role, full_name)
VALUES
  ('00000000-0000-0000-0000-000000000291', '00000000-0000-0000-0000-000000000191', '00000000-0000-0000-0000-000000000191', 'resident', 'Handover A'),
  ('00000000-0000-0000-0000-000000000292', '00000000-0000-0000-0000-000000000191', '00000000-0000-0000-0000-000000000192', 'resident', 'Handover B');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000000191","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000000191","user_role":"resident"}}';

SELECT lives_ok(
  $$SELECT public.register_push_token('ExponentPushToken[handover-device]', 'ios')$$,
  'account A registers the device token'
);
SELECT is(
  (SELECT user_id FROM public.push_tokens WHERE token = 'ExponentPushToken[handover-device]'),
  '00000000-0000-0000-0000-000000000191'::uuid,
  'the token belongs to A'
);

-- The next person signs in on the same phone: the token is the same.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000000192","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000000191","user_role":"resident"}}';

SELECT lives_ok(
  $$SELECT public.register_push_token('ExponentPushToken[handover-device]', 'ios')$$,
  'account B takes the device token over'
);
SELECT is(
  (SELECT count(*) FROM public.push_tokens WHERE token = 'ExponentPushToken[handover-device]'),
  1::bigint,
  'the device keeps exactly one token row'
);
SELECT is(
  (SELECT user_id FROM public.push_tokens WHERE token = 'ExponentPushToken[handover-device]'),
  '00000000-0000-0000-0000-000000000192'::uuid,
  'the token now points at B, not A'
);

-- A suspended membership cannot claim a device.
RESET ROLE;
UPDATE public.profiles SET status = 'suspended'
 WHERE user_id = '00000000-0000-0000-0000-000000000192';
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.register_push_token('ExponentPushToken[suspended-device]', 'android')$$,
  NULL,
  'a suspended account cannot register a push token'
);

-- Anonymous callers are refused before any row is touched.
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims TO '{}';
SELECT throws_ok(
  $$SELECT public.register_push_token('ExponentPushToken[anon-device]', 'android')$$,
  NULL,
  'an anonymous caller cannot register a push token'
);

SELECT * FROM finish();
ROLLBACK;
