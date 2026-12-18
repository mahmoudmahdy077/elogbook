-- S5-L14 — platform-wide web module switches are audited and platform-only.
-- Only active platform operators may toggle a flag; the change and its
-- before/after audit row commit together. Direct table reads stay closed.
BEGIN;
SELECT plan(18);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f6b01', '00000000-0000-0000-0000-000000000000', 's5-flags-operator@example.com'),
  ('00000000-0000-0000-0000-0000000f6b02', '00000000-0000-0000-0000-000000000000', 's5-flags-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f6b01', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

DELETE FROM public.platform_web_feature_flags
WHERE module_key IN ('reflections', 'milestones', 'benchmarks', 'compliance', 'duty_hours');
DELETE FROM public.platform_audit_logs
WHERE actor_user_id IN (
  '00000000-0000-0000-0000-0000000f6b01',
  '00000000-0000-0000-0000-0000000f6b02'
);

-- 1-4. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.set_platform_web_feature_flag(text,boolean,text)', 'EXECUTE'),
  false,
  'anon cannot execute set_platform_web_feature_flag'
);
SELECT is(
  has_function_privilege('authenticated', 'public.set_platform_web_feature_flag(text,boolean,text)', 'EXECUTE'),
  true,
  'authenticated can execute set_platform_web_feature_flag'
);
SELECT is(
  has_function_privilege('anon', 'public.get_platform_web_feature_flags()', 'EXECUTE'),
  false,
  'anon cannot execute get_platform_web_feature_flags'
);
SELECT is(
  has_function_privilege('authenticated', 'public.get_platform_web_feature_flags()', 'EXECUTE'),
  true,
  'authenticated can execute get_platform_web_feature_flags'
);

-- 5. A signed-in non-operator is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f6b02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.set_platform_web_feature_flag('benchmarks', false, 'incident')$$,
  '42501',
  NULL,
  'non-operator cannot toggle a platform module flag'
);

-- 6. Direct table access stays closed to authenticated users.
SELECT throws_ok(
  $$SELECT count(*) FROM public.platform_web_feature_flags$$,
  '42501',
  NULL,
  'authenticated cannot read platform_web_feature_flags directly'
);

-- 7. Active operator is refused invalid input.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f6b01","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.set_platform_web_feature_flag('billing', false, 'nope')$$,
  '22023',
  NULL,
  'unknown module key is refused'
);
SELECT throws_ok(
  $$SELECT public.set_platform_web_feature_flag('benchmarks', NULL, 'nope')$$,
  '22023',
  NULL,
  'null enabled value is refused'
);
SELECT throws_ok(
  $$SELECT public.set_platform_web_feature_flag('benchmarks', false, repeat('x', 301))$$,
  '22023',
  NULL,
  'reason longer than 300 characters is refused'
);

-- 8-11. Active operator disables benchmarks; row + audit written together.
SELECT is(
  (public.set_platform_web_feature_flag('benchmarks', false, 'incident 42') ->> 'enabled')::boolean,
  false,
  'active operator disables a module'
);
SELECT is(
  (public.get_platform_web_feature_flags() -> 0 ->> 'module_key'),
  'benchmarks',
  'read RPC exposes the stored flag'
);
SELECT is(
  (public.get_platform_web_feature_flags() -> 0 ->> 'enabled')::boolean,
  false,
  'read RPC reports the module disabled'
);

RESET ROLE;
SELECT is(
  (SELECT (after_state ->> 'enabled')::boolean
   FROM public.platform_audit_logs
   WHERE actor_user_id = '00000000-0000-0000-0000-0000000f6b01'
     AND action = 'platform_web_feature_flag_update'
     AND resource_type = 'platform_web_feature_flag'
     AND resource_id = 'benchmarks'),
  false,
  'platform audit row records the disabled state'
);

-- 12-16. Reactivating writes a second row with before=false, after=true.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f6b01","role":"authenticated"}';
SELECT is(
  (public.set_platform_web_feature_flag('benchmarks', true, 'resolved') ->> 'enabled')::boolean,
  true,
  'active operator re-enables the module'
);
SELECT is(
  (public.get_platform_web_feature_flags() -> 0 ->> 'enabled')::boolean,
  true,
  'read RPC reports the module enabled again'
);

RESET ROLE;
SELECT is(
  (SELECT count(*)::int
   FROM public.platform_audit_logs
   WHERE actor_user_id = '00000000-0000-0000-0000-0000000f6b01'
     AND action = 'platform_web_feature_flag_update'
     AND resource_id = 'benchmarks'),
  2,
  'two audit rows recorded for two toggles'
);
-- now() is constant inside the test transaction, so both audit rows share
-- created_at; select the re-enable row by its content instead of ordering by time.
SELECT is(
  (SELECT (after_state ->> 'reason')
   FROM public.platform_audit_logs
   WHERE actor_user_id = '00000000-0000-0000-0000-0000000f6b01'
     AND action = 'platform_web_feature_flag_update'
     AND resource_id = 'benchmarks'
     AND (after_state ->> 'enabled')::boolean = true),
  'resolved',
  're-enable audit row keeps the operator reason'
);
SELECT is(
  (SELECT count(*)::int
   FROM public.platform_audit_logs
   WHERE actor_user_id = '00000000-0000-0000-0000-0000000f6b01'
     AND action = 'platform_web_feature_flag_update'
     AND resource_id = 'benchmarks'
     AND (after_state ->> 'enabled')::boolean = true
     AND (before_state ->> 'enabled')::boolean = false),
  1,
  're-enable audit row records previous state disabled and new state enabled'
);

SELECT * FROM finish();
ROLLBACK;
