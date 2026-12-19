-- S5-L16 — platform operator email lookup is read-only and platform-only.
-- Only active platform operators may look up a user by exact email; the
-- response carries display fields only and never exposes auth.users directly.
BEGIN;
SELECT plan(12);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES (
  '00000000-0000-0000-0000-0000000e8a01',
  'S5 Lookup Tenant',
  's5-lookup-tenant',
  'institution',
  'salt-s5-lookup'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000e8b01', '00000000-0000-0000-0000-000000000000', 's5-lookup-operator@example.com'),
  ('00000000-0000-0000-0000-0000000e8b02', '00000000-0000-0000-0000-000000000000', 's5-lookup-outsider@example.com'),
  ('00000000-0000-0000-0000-0000000e8b03', '00000000-0000-0000-0000-000000000000', 'S5-Lookup-Target@Example.com'),
  ('00000000-0000-0000-0000-0000000e8b04', '00000000-0000-0000-0000-000000000000', 's5-lookup-noprofile@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000e8b01', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

DELETE FROM public.profiles WHERE user_id IN (
  '00000000-0000-0000-0000-0000000e8b01',
  '00000000-0000-0000-0000-0000000e8b02',
  '00000000-0000-0000-0000-0000000e8b03',
  '00000000-0000-0000-0000-0000000e8b04'
);
INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-0000000e8c01', '00000000-0000-0000-0000-0000000e8a01', '00000000-0000-0000-0000-0000000e8b01', 'admin', 'S5 Lookup Operator', 'active'),
  ('00000000-0000-0000-0000-0000000e8c02', '00000000-0000-0000-0000-0000000e8a01', '00000000-0000-0000-0000-0000000e8b02', 'admin', 'S5 Lookup Outsider', 'active'),
  ('00000000-0000-0000-0000-0000000e8c03', '00000000-0000-0000-0000-0000000e8a01', '00000000-0000-0000-0000-0000000e8b03', 'resident', 'S5 Lookup Target', 'active');

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.lookup_platform_user_by_email(text)', 'EXECUTE'),
  false,
  'anon cannot execute lookup_platform_user_by_email'
);
SELECT is(
  has_function_privilege('authenticated', 'public.lookup_platform_user_by_email(text)', 'EXECUTE'),
  true,
  'authenticated can execute lookup_platform_user_by_email'
);

-- 3. A signed-in non-operator is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000e8b02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.lookup_platform_user_by_email('s5-lookup-target@example.com')$$,
  '42501',
  NULL,
  'non-operator cannot look up users by email'
);

-- 4-6. Active operator gets validation errors for bad email input.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000e8b01","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.lookup_platform_user_by_email('not-an-email')$$,
  '22023',
  NULL,
  'malformed email is refused'
);
SELECT throws_ok(
  $$SELECT public.lookup_platform_user_by_email('')$$,
  '22023',
  NULL,
  'empty email is refused'
);
SELECT throws_ok(
  $$SELECT public.lookup_platform_user_by_email(NULL)$$,
  '22023',
  NULL,
  'null email is refused'
);

-- 7-9. Active operator finds a user case-insensitively with trimmed input.
SELECT is(
  (public.lookup_platform_user_by_email('  s5-lookup-target@example.com ') ->> 'user_id'),
  '00000000-0000-0000-0000-0000000e8b03',
  'operator finds the user by email regardless of case and surrounding spaces'
);
SELECT is(
  (public.lookup_platform_user_by_email('s5-lookup-target@example.com') ->> 'full_name'),
  'S5 Lookup Target',
  'lookup returns the profile display name'
);
SELECT is(
  (public.lookup_platform_user_by_email('s5-lookup-target@example.com') -> 'has_profile')::boolean,
  true,
  'lookup reports that the user has a profile'
);

-- 10. Unknown email returns NULL instead of raising.
SELECT is(
  public.lookup_platform_user_by_email('nobody-here@example.com'),
  NULL,
  'unknown email returns null'
);

-- 11. Auth account without a profile is reported honestly as not grantable.
SELECT is(
  (public.lookup_platform_user_by_email('s5-lookup-noprofile@example.com') -> 'has_profile')::boolean,
  false,
  'auth user without a profile reports has_profile false'
);

-- 12. Authenticated callers still cannot read auth.users directly.
SELECT throws_ok(
  $$SELECT count(*) FROM auth.users$$,
  '42501',
  NULL,
  'authenticated cannot read auth.users directly'
);

SELECT * FROM finish();
ROLLBACK;
