-- S5-L2 — web announcements: live filtering, validation, audit, fail-closed.
BEGIN;
SELECT plan(11);

INSERT INTO auth.users (id, instance_id, email)
VALUES
  ('00000000-0000-0000-0000-00000005d001', '00000000-0000-0000-0000-000000000000', 's5-ann-admin@example.com'),
  ('00000000-0000-0000-0000-00000005d002', '00000000-0000-0000-0000-000000000000', 's5-ann-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-00000005d001', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

SELECT is(
  jsonb_array_length(public.get_active_web_announcements()),
  0,
  'no live announcements initially'
);

SELECT throws_ok(
  $$ SELECT public.save_platform_web_announcement(
       NULL, 'x', 'y', 'info', TRUE, NULL, NULL,
       '00000000-0000-0000-0000-00000005d002') $$,
  '42501',
  NULL,
  'non-platform actor cannot publish an announcement'
);

SELECT throws_ok(
  $$ SELECT public.save_platform_web_announcement(
       NULL, '  ', 'y', 'info', TRUE, NULL, NULL,
       '00000000-0000-0000-0000-00000005d001') $$,
  '22023',
  NULL,
  'empty title rejected'
);

SELECT throws_ok(
  $$ SELECT public.save_platform_web_announcement(
       NULL, 'x', 'y', 'panic', TRUE, NULL, NULL,
       '00000000-0000-0000-0000-00000005d001') $$,
  '22023',
  NULL,
  'unknown severity rejected'
);

SELECT is(
  (public.save_platform_web_announcement(
    NULL, '  Scheduled upgrade  ', '  Web offline at 02:00 UTC.  ', 'warning', TRUE,
    now() - interval '1 minute', now() + interval '2 hours',
    '00000000-0000-0000-0000-00000005d001') ->> 'title'),
  'Scheduled upgrade',
  'platform admin publishes a trimmed announcement'
);

SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'web_announcement_create'
     AND actor_user_id = '00000000-0000-0000-0000-00000005d001'
     AND before_state IS NULL
     AND after_state ->> 'title' = 'Scheduled upgrade'),
  1,
  'create writes actor and after-state audit row'
);

SELECT is(
  jsonb_array_length(public.get_active_web_announcements()),
  1,
  'live announcement is publicly readable'
);

SELECT is(
  (public.save_platform_web_announcement(
    (SELECT id FROM public.platform_web_announcements LIMIT 1),
    'Scheduled upgrade', 'Web offline at 02:00 UTC.', 'warning', FALSE,
    now() - interval '1 minute', NULL,
    '00000000-0000-0000-0000-00000005d001') ->> 'active'),
  'false',
  'platform admin can deactivate an announcement'
);

SELECT is(
  jsonb_array_length(public.get_active_web_announcements()),
  0,
  'deactivated announcement is hidden from public read'
);

SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'web_announcement_update'
     AND before_state ->> 'active' = 'true'
     AND after_state ->> 'active' = 'false'),
  1,
  'update writes before/after audit row'
);

UPDATE public.platform_web_announcements
SET active = TRUE,
    starts_at = now() - interval '2 hours',
    expires_at = now() - interval '1 minute';

SELECT is(
  jsonb_array_length(public.get_active_web_announcements()),
  0,
  'expired announcement is hidden from public read'
);

SELECT * FROM finish();
ROLLBACK;
