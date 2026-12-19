-- S5-L18 — tenant-targeted web announcements: targeting validation, audit
-- before/after tenant_id, platform-wide root read, tenant-aware slug read,
-- severity ordering, output allowlist, deactivation and tenant cascade.
BEGIN;
SELECT plan(26);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES
  ('00000000-0000-0000-0000-0000005a1101', 'S5 Target Tenant', 's5-target-tenant', 'institution', 'salt-s5-target'),
  ('00000000-0000-0000-0000-0000005a1102', 'S5 Other Tenant', 's5-other-tenant', 'institution', 'salt-s5-other')
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email)
VALUES
  ('00000000-0000-0000-0000-0000005a1201', '00000000-0000-0000-0000-000000000000', 's5-tenant-ann-admin@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000005a1201', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

DELETE FROM public.platform_web_announcements;
DELETE FROM public.platform_audit_logs
WHERE actor_user_id = '00000000-0000-0000-0000-0000005a1201';

-- 1. Only the expanded save signature remains (no unvalidated 8-arg overload).
SELECT is(
  (SELECT count(*)::int
   FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace
     AND proname = 'save_platform_web_announcement'),
  1,
  'single save_platform_web_announcement signature remains'
);

-- 2-4. Save RPC stays platform-operator only via service_role grant.
SELECT is(
  has_function_privilege('anon', 'public.save_platform_web_announcement(uuid,text,text,text,boolean,timestamptz,timestamptz,uuid,uuid)', 'EXECUTE'),
  false,
  'anon cannot execute save_platform_web_announcement'
);
SELECT is(
  has_function_privilege('authenticated', 'public.save_platform_web_announcement(uuid,text,text,text,boolean,timestamptz,timestamptz,uuid,uuid)', 'EXECUTE'),
  false,
  'authenticated cannot execute save_platform_web_announcement'
);
SELECT is(
  has_function_privilege('service_role', 'public.save_platform_web_announcement(uuid,text,text,text,boolean,timestamptz,timestamptz,uuid,uuid)', 'EXECUTE'),
  true,
  'service_role can execute save_platform_web_announcement'
);

-- 5-6. Tenant-aware read stays publicly executable like the root read.
SELECT is(
  has_function_privilege('anon', 'public.get_active_web_announcements_for_tenant(text)', 'EXECUTE'),
  true,
  'anon can execute get_active_web_announcements_for_tenant'
);
SELECT is(
  has_function_privilege('authenticated', 'public.get_active_web_announcements_for_tenant(text)', 'EXECUTE'),
  true,
  'authenticated can execute get_active_web_announcements_for_tenant'
);

-- 7. Unknown target tenant is rejected.
SELECT throws_ok(
  $$ SELECT public.save_platform_web_announcement(
       NULL, 'Bad target', 'x', 'info', TRUE, NULL, NULL,
       '00000000-0000-0000-0000-0000005a1201',
       '00000000-0000-0000-0000-000000999999') $$,
  'P0002',
  NULL,
  'unknown target tenant rejected'
);

-- 8. Platform-wide create keeps tenant_id NULL.
SELECT ok(
  (public.save_platform_web_announcement(
    NULL, 'Platform wide', 'Visible to all', 'info', TRUE,
    now() - interval '1 minute', NULL,
    '00000000-0000-0000-0000-0000005a1201', NULL) ->> 'tenant_id') IS NULL,
  'platform-wide announcement has null tenant_id'
);

-- 9-10. Targeted creates return the target tenant id.
SELECT is(
  public.save_platform_web_announcement(
    NULL, 'Only T1', 'For target tenant', 'critical', TRUE,
    now() - interval '1 minute', NULL,
    '00000000-0000-0000-0000-0000005a1201',
    '00000000-0000-0000-0000-0000005a1101') ->> 'tenant_id',
  '00000000-0000-0000-0000-0000005a1101',
  'targeted create returns target tenant id'
);
SELECT is(
  public.save_platform_web_announcement(
    NULL, 'Only T2', 'For other tenant', 'warning', TRUE,
    now() - interval '1 minute', NULL,
    '00000000-0000-0000-0000-0000005a1201',
    '00000000-0000-0000-0000-0000005a1102') ->> 'tenant_id',
  '00000000-0000-0000-0000-0000005a1102',
  'second targeted create returns its tenant id'
);

-- 11. Targeted create audits tenant_id in after_state.
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'web_announcement_create'
     AND actor_user_id = '00000000-0000-0000-0000-0000005a1201'
     AND before_state IS NULL
     AND after_state ->> 'title' = 'Only T1'
     AND after_state ->> 'tenant_id' = '00000000-0000-0000-0000-0000005a1101'),
  1,
  'create audit includes after-state tenant_id'
);

-- 12-13. Root RPC returns platform-wide live rows only.
SELECT is(
  jsonb_array_length(public.get_active_web_announcements()),
  1,
  'root read returns only platform-wide announcements'
);
SELECT is(
  public.get_active_web_announcements() -> 0 ->> 'title',
  'Platform wide',
  'root read returns the platform-wide row'
);

-- 14-17. Tenant read merges targeted + platform-wide rows, ordered, allowlisted.
SELECT is(
  jsonb_array_length(public.get_active_web_announcements_for_tenant('s5-target-tenant')),
  2,
  'target tenant sees targeted and platform-wide announcements'
);
SELECT is(
  public.get_active_web_announcements_for_tenant('s5-target-tenant') -> 0 ->> 'title',
  'Only T1',
  'critical targeted announcement sorts first'
);
SELECT ok(
  public.get_active_web_announcements_for_tenant('s5-target-tenant')::text NOT LIKE '%Only T2%',
  'other tenant announcement is hidden'
);
SELECT ok(
  NOT (public.get_active_web_announcements_for_tenant('s5-target-tenant') -> 0
       ?| array['tenant_id', 'created_by', 'updated_by']),
  'tenant-facing rows omit tenant and actor ids'
);

-- 18-19. Unknown/null slugs fall back to platform-wide rows only.
SELECT is(
  jsonb_array_length(public.get_active_web_announcements_for_tenant('no-such-tenant')),
  1,
  'unknown slug returns platform-wide rows only'
);
SELECT is(
  jsonb_array_length(public.get_active_web_announcements_for_tenant(NULL::text)),
  1,
  'null slug returns platform-wide rows only'
);

-- 20-22. Moving a target audits before/after tenant_id and changes visibility.
SELECT is(
  (SELECT public.save_platform_web_announcement(
     a.id, a.title, a.body, a.severity, TRUE,
     now() - interval '1 minute', NULL,
     '00000000-0000-0000-0000-0000005a1201',
     '00000000-0000-0000-0000-0000005a1102')
   FROM public.platform_web_announcements a
   WHERE a.title = 'Only T1') ->> 'tenant_id',
  '00000000-0000-0000-0000-0000005a1102',
  'update can retarget an announcement to another tenant'
);
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'web_announcement_update'
     AND actor_user_id = '00000000-0000-0000-0000-0000005a1201'
     AND before_state ->> 'title' = 'Only T1'
     AND before_state ->> 'tenant_id' = '00000000-0000-0000-0000-0000005a1101'
     AND after_state ->> 'tenant_id' = '00000000-0000-0000-0000-0000005a1102'),
  1,
  'update audit records before and after tenant_id'
);
SELECT is(
  jsonb_array_length(public.get_active_web_announcements_for_tenant('s5-target-tenant')),
  1,
  'retargeted announcement leaves the previous tenant'
);

-- 23-24. Deactivating a targeted announcement hides it from its new tenant
-- (separate statements so the read cannot be evaluated before the update).
SELECT is(
  (SELECT public.save_platform_web_announcement(
     a.id, a.title, a.body, a.severity, FALSE,
     now() - interval '1 minute', NULL,
     '00000000-0000-0000-0000-0000005a1201',
     '00000000-0000-0000-0000-0000005a1102') ->> 'active'
   FROM public.platform_web_announcements a
   WHERE a.title = 'Only T1'),
  'false',
  'deactivating a targeted announcement returns active=false'
);
SELECT is(
  jsonb_array_length(public.get_active_web_announcements_for_tenant('s5-other-tenant')),
  2,
  'deactivated targeted announcement is hidden; other tenant still sees own and platform-wide rows'
);

-- 25. The tenant FK is ON DELETE CASCADE (a hard tenant delete is blocked by
-- the append-only audit log trigger in this schema, so assert the FK contract).
SELECT is(
  (SELECT confdeltype::text
   FROM pg_constraint
   WHERE conname = 'platform_web_announcements_tenant_id_fkey'
     AND conrelid = 'public.platform_web_announcements'::regclass),
  'c',
  'targeted announcements cascade when a tenant is removed'
);

-- 26. Root platform-wide announcement remains live after deactivation of a target.
SELECT is(
  jsonb_array_length(public.get_active_web_announcements()),
  1,
  'root read still returns the platform-wide announcement'
);

SELECT * FROM finish();
ROLLBACK;
