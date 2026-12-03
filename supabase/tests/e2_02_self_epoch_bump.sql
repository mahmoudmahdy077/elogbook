-- E2 loop 4: self-service epoch bump for password changes.
--
-- The reset-password page must revoke tokens minted before the new password.
-- bump_own_auth_epoch() takes no target: it bumps auth.uid() only, so an
-- authenticated user cannot bump someone else. The admin path uses the
-- service-role bump_auth_epoch(uuid) and must not be executable by users.
BEGIN;
SELECT plan(5);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000e2d1', '00000000-0000-0000-0000-000000000000', 'e2-self-a@example.com'),
  ('00000000-0000-0000-0000-00000000e2d2', '00000000-0000-0000-0000-000000000000', 'e2-self-b@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000e2e1', 'E2 Self', 'e2-self', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN ('00000000-0000-0000-0000-00000000e2d1', '00000000-0000-0000-0000-00000000e2d2');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000e2f1', '00000000-0000-0000-0000-00000000e2e1', '00000000-0000-0000-0000-00000000e2d1', 'resident', 'Self A', 'active'),
  ('00000000-0000-0000-0000-00000000e2f2', '00000000-0000-0000-0000-00000000e2e1', '00000000-0000-0000-0000-00000000e2d2', 'resident', 'Self B', 'active');

-- The function exists and is executable by authenticated.
SELECT ok(
  to_regprocedure('public.bump_own_auth_epoch()') IS NOT NULL,
  'bump_own_auth_epoch() exists'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.bump_own_auth_epoch()', 'execute'),
  'authenticated may call bump_own_auth_epoch()'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.bump_auth_epoch(uuid)', 'execute'),
  'authenticated may not call the admin bump_auth_epoch(uuid)'
);

-- As user A, the self-service function bumps only A.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e2d1","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e2e1","user_role":"resident"}}';
SELECT is(public.bump_own_auth_epoch(), 1, 'self-service bump returns the new epoch');
RESET ROLE;

SELECT is(
  (SELECT auth_epoch FROM public.profiles WHERE id = '00000000-0000-0000-0000-00000000e2f2'),
  0,
  'the self-service bump does not touch another user'
);

ROLLBACK;
