-- S5-L1 — web maintenance state, audit and fail-closed semantics.
BEGIN;
SELECT plan(10);

INSERT INTO auth.users (id, instance_id, email)
VALUES
  ('00000000-0000-0000-0000-00000005c001', '00000000-0000-0000-0000-000000000000', 's5-web-admin@example.com'),
  ('00000000-0000-0000-0000-00000005c002', '00000000-0000-0000-0000-000000000000', 's5-web-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-00000005c001', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

SELECT is(
  (public.get_web_maintenance_state() ->> 'mode'),
  'off',
  'initial public state is off'
);

SELECT throws_ok(
  $$ SELECT public.set_platform_web_maintenance('full', 'x', NULL, '00000000-0000-0000-0000-00000005c002') $$,
  '42501',
  NULL,
  'non-platform actor cannot change maintenance'
);

SELECT is(
  (public.set_platform_web_maintenance(
    'full', '  Upgrading  ', now() + interval '2 hours',
    '00000000-0000-0000-0000-00000005c001'
  ) ->> 'mode'),
  'full',
  'platform admin can enable full maintenance'
);

SELECT is(
  (public.get_web_maintenance_state() ->> 'message'),
  'Upgrading',
  'message is trimmed and publicly readable'
);

SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'web_maintenance_update'
     AND actor_user_id = '00000000-0000-0000-0000-00000005c001'
     AND before_state ->> 'mode' = 'off'
     AND after_state ->> 'mode' = 'full'),
  1,
  'change writes actor and before/after audit row'
);

SELECT is(
  (SELECT count(*)::int FROM public.platform_web_maintenance_revisions WHERE revision = 1),
  1,
  'change appends revision 1'
);

SELECT is(
  (public.set_platform_web_maintenance(
    'off', 'stale message', NULL,
    '00000000-0000-0000-0000-00000005c001'
  ) ->> 'message'),
  NULL,
  'turning off clears message'
);

SELECT is(
  (public.set_platform_web_maintenance(
    'read_only', 'Nightly import', now() + interval '1 hour',
    '00000000-0000-0000-0000-00000005c001'
  ) ->> 'revision'),
  '3',
  'revision increments on each change'
);

-- Expired windows report off even before a cleanup write.
UPDATE public.platform_web_maintenance
SET expires_at = now() - interval '1 minute'
WHERE id = TRUE;
SELECT is(
  (public.get_web_maintenance_state() ->> 'mode'),
  'off',
  'expired window reports off'
);

SELECT throws_ok(
  $$ UPDATE public.platform_audit_logs SET action = 'tampered' $$,
  '42501',
  NULL,
  'platform_audit_logs is append-only'
);

SELECT * FROM finish();
ROLLBACK;
