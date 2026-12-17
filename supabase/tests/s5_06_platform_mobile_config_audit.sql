-- S5-L10 — global mobile policy updates are validated and audited.
-- Only active platform operators may execute the RPC; every successful change
-- writes a before/after row to platform_audit_logs in the same transaction.
BEGIN;
SELECT plan(15);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f0b01', '00000000-0000-0000-0000-000000000000', 's5-mobile-admin@example.com'),
  ('00000000-0000-0000-0000-0000000f0b02', '00000000-0000-0000-0000-000000000000', 's5-mobile-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f0b01', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

-- Reset singleton so assertions are deterministic.
UPDATE public.platform_mobile_config
SET maintenance_mode = FALSE,
    maintenance_message = NULL,
    min_app_version = NULL,
    force_update = FALSE,
    update_url = NULL,
    announcement = NULL
WHERE id = TRUE;

-- 1-2. Function privileges: never anon, allowed for authenticated (the RPC
-- itself enforces active-operator authority from auth.uid()).
SELECT is(
  has_function_privilege('anon', 'public.set_platform_mobile_config(boolean,text,text,boolean,text,jsonb)', 'EXECUTE'),
  false,
  'anon cannot execute set_platform_mobile_config'
);
SELECT is(
  has_function_privilege('authenticated', 'public.set_platform_mobile_config(boolean,text,text,boolean,text,jsonb)', 'EXECUTE'),
  true,
  'authenticated can execute set_platform_mobile_config'
);

-- 3. A signed-in user without an active platform admin row is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f0b02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.set_platform_mobile_config(TRUE, 'down', NULL, FALSE, NULL, NULL)$$,
  '42501',
  NULL,
  'non-operator cannot change the global mobile policy'
);

-- 4. Active operator turns global maintenance on; trimmed values saved.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f0b01","role":"authenticated"}';
SELECT is(
  (public.set_platform_mobile_config(
    TRUE, '  Scheduled maintenance  ', '2.1.0', FALSE, 'https://apps.example.com/update',
    '{"id":"fixed-id","title":"Update","body":"Install 2.1.0","severity":"warning"}'::jsonb
  ) ->> 'maintenance_mode'),
  'true',
  'active operator enables global maintenance'
);

-- 5. The change wrote exactly one before/after audit row with the actor.
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_mobile_config_update'
     AND resource_type = 'platform_mobile_config'
     AND resource_id = 'global'
     AND actor_user_id = '00000000-0000-0000-0000-0000000f0b01'
     AND before_state->>'maintenance_mode' = 'false'
     AND after_state->>'maintenance_mode' = 'true'),
  1,
  'update writes one platform audit row with before/after state'
);

SELECT is(
  (SELECT after_state->'announcement'->>'title' FROM public.platform_audit_logs
   WHERE action = 'platform_mobile_config_update'
   ORDER BY created_at DESC LIMIT 1),
  'Update',
  'audit row records the announcement snapshot'
);
SET LOCAL ROLE authenticated;

-- 6-10. Server-side validation mirrors the route.
SELECT throws_ok(
  $$SELECT public.set_platform_mobile_config(FALSE, NULL, 'not-a-version', FALSE, NULL, NULL)$$,
  '22023',
  NULL,
  'malformed min_app_version rejected'
);
SELECT throws_ok(
  $$SELECT public.set_platform_mobile_config(FALSE, NULL, NULL, TRUE, NULL, NULL)$$,
  '22023',
  NULL,
  'forced update without min_app_version rejected'
);
SELECT throws_ok(
  $$SELECT public.set_platform_mobile_config(FALSE, NULL, NULL, FALSE, 'http://insecure.example.com', NULL)$$,
  '22023',
  NULL,
  'non-https update_url rejected'
);
SELECT throws_ok(
  $$SELECT public.set_platform_mobile_config(FALSE, repeat('x', 501), NULL, FALSE, NULL, NULL)$$,
  '22023',
  NULL,
  'maintenance message over 500 characters rejected'
);
SELECT throws_ok(
  $$SELECT public.set_platform_mobile_config(FALSE, NULL, NULL, FALSE, NULL, '["not","object"]'::jsonb)$$,
  '22023',
  NULL,
  'announcement must be an object or null'
);

-- 11. Editing an unrelated setting keeps the dismissal id stable while the
-- announcement text is unchanged; the new title/body gets a new id later.
SELECT is(
  (public.set_platform_mobile_config(
    FALSE, NULL, '2.1.0', FALSE, NULL,
    '{"id":"another-id","title":"Update","body":"Install 2.1.0","severity":"warning"}'::jsonb
  ) -> 'announcement' ->> 'id'),
  'fixed-id',
  'unchanged announcement text keeps the previous dismissal id'
);

-- 12. A second update writes a second audit row (append-only trail).
SELECT is(
  (public.set_platform_mobile_config(
    FALSE, NULL, '2.2.0', TRUE, NULL,
    '{"title":"Urgent","body":"Install 2.2.0 now","severity":"critical"}'::jsonb
  ) ->> 'min_app_version'),
  '2.2.0',
  'operator can raise the version floor later'
);
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_mobile_config_update'),
  3,
  'each successful change appends one audit row'
);

-- 13. Direct UPDATE by authenticated remains blocked by RLS (unchanged).
SET LOCAL ROLE authenticated;
UPDATE public.platform_mobile_config SET force_update = FALSE WHERE id = TRUE;
RESET ROLE;
SELECT is(
  (SELECT force_update FROM public.platform_mobile_config WHERE id = TRUE),
  true,
  'authenticated cannot bypass the audited RPC with a direct update'
);

ROLLBACK;
