-- S5-L13 — platform editorial page mutations write platform_audit_logs
-- transactionally. Only active platform operators may execute the RPCs;
-- pages are constrained to platform scope; draft saves and publishes audit.
BEGIN;
SELECT plan(21);

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-0000000f5c02', '00000000-0000-0000-0000-000000000000', 's5-page-audit-operator@example.com'),
  ('00000000-0000-0000-0000-0000000f5c03', '00000000-0000-0000-0000-000000000000', 's5-page-audit-outsider@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.platform_admins (user_id, status)
VALUES ('00000000-0000-0000-0000-0000000f5c02', 'active')
ON CONFLICT (user_id) DO UPDATE SET status = 'active';

DELETE FROM public.platform_audit_logs
WHERE actor_user_id IN (
  '00000000-0000-0000-0000-0000000f5c02',
  '00000000-0000-0000-0000-0000000f5c03'
);

-- 1-3. Never callable by anon.
SELECT is(
  has_function_privilege('anon', 'public.platform_create_web_page(text,text,jsonb)', 'EXECUTE'),
  false,
  'anon cannot execute platform_create_web_page'
);
SELECT is(
  has_function_privilege('anon', 'public.platform_save_web_page_draft(uuid,jsonb)', 'EXECUTE'),
  false,
  'anon cannot execute platform_save_web_page_draft'
);
SELECT is(
  has_function_privilege('anon', 'public.platform_publish_web_page(uuid,uuid,uuid,boolean)', 'EXECUTE'),
  false,
  'anon cannot execute platform_publish_web_page'
);

-- 4-6. Allowed for signed-in callers (the RPC enforces operator authority).
SELECT is(
  has_function_privilege('authenticated', 'public.platform_create_web_page(text,text,jsonb)', 'EXECUTE'),
  true,
  'authenticated can execute platform_create_web_page'
);
SELECT is(
  has_function_privilege('authenticated', 'public.platform_save_web_page_draft(uuid,jsonb)', 'EXECUTE'),
  true,
  'authenticated can execute platform_save_web_page_draft'
);
SELECT is(
  has_function_privilege('authenticated', 'public.platform_publish_web_page(uuid,uuid,uuid,boolean)', 'EXECUTE'),
  true,
  'authenticated can execute platform_publish_web_page'
);

-- 7. A signed-in non-operator is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c03","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_create_web_page('s5-hijack', 'en', '{"blocks":[]}'::jsonb)$$,
  '42501',
  NULL,
  'non-operator cannot create a platform page'
);

-- 8. Active operator creates a page with a draft revision.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c02","role":"authenticated"}';
SELECT is(
  (public.platform_create_web_page(
    's5-audited-page', 'en', '{"blocks":[{"type":"text","body":"v1"}]}'::jsonb
  )->'page'->>'slug'),
  's5-audited-page',
  'active operator creates a platform page through the RPC'
);

RESET ROLE;
-- 9. Page and initial draft exist with the operator as author.
SELECT is(
  (SELECT count(*)::int
   FROM public.site_pages p
   JOIN public.site_page_revisions r ON r.page_id = p.id
   WHERE p.slug = 's5-audited-page' AND p.scope = 'platform' AND p.tenant_id IS NULL
     AND r.status = 'draft' AND r.author_id = '00000000-0000-0000-0000-0000000f5c02'),
  1,
  'platform page and draft revision created together'
);

-- 10. Create writes one platform audit row with the draft revision id.
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_page_create'
     AND resource_type = 'site_page'
     AND actor_user_id = '00000000-0000-0000-0000-0000000f5c02'
     AND before_state IS NULL
     AND after_state->'page'->>'slug' = 's5-audited-page'
     AND after_state->>'revision_id' IN (
       SELECT r.id::text FROM public.site_page_revisions r
       JOIN public.site_pages p ON p.id = r.page_id
       WHERE p.slug = 's5-audited-page'
     )),
  1,
  'create writes one platform audit row with page and revision ids'
);

CREATE TEMP TABLE s5_08_ref ON COMMIT DROP AS
SELECT p.id AS page_id,
       (SELECT r.id FROM public.site_page_revisions r
        WHERE r.page_id = p.id AND r.content->'blocks'->0->>'body' = 'v1') AS rev1
FROM public.site_pages p
WHERE p.slug = 's5-audited-page';
ALTER TABLE s5_08_ref ADD COLUMN rev2 UUID;
GRANT SELECT ON s5_08_ref TO authenticated;

-- 11. Invalid slug is rejected inside the RPC.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_create_web_page('Bad Slug!', 'en', '{"blocks":[]}'::jsonb)$$,
  '22023',
  NULL,
  'RPC rejects an invalid slug'
);

-- 12. Draft save returns a new revision id.
SELECT is(
  (public.platform_save_web_page_draft(
    (SELECT page_id FROM s5_08_ref),
    '{"blocks":[{"type":"text","body":"v2"}]}'::jsonb
  )->'revision'->>'id') IS NOT NULL,
  true,
  'active operator saves a new draft through the RPC'
);

RESET ROLE;
-- 13. Second draft revision exists.
SELECT is(
  (SELECT count(*)::int FROM public.site_page_revisions r
   JOIN public.site_pages p ON p.id = r.page_id
   WHERE p.slug = 's5-audited-page'),
  2,
  'draft save adds a second revision'
);

UPDATE s5_08_ref
SET rev2 = (SELECT r.id FROM public.site_page_revisions r
            JOIN public.site_pages p ON p.id = r.page_id
            WHERE p.slug = 's5-audited-page' AND r.content->'blocks'->0->>'body' = 'v2');

-- 14. Draft save writes one platform audit row with before/after revision.
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_page_update'
     AND resource_type = 'site_page'
     AND resource_id = (SELECT id::text FROM public.site_pages WHERE slug = 's5-audited-page')
     AND before_state->>'published_revision_id' IS NULL
     AND after_state->>'revision_id' IN (
       SELECT r.id::text FROM public.site_page_revisions r
       JOIN public.site_pages p ON p.id = r.page_id
       WHERE p.slug = 's5-audited-page' AND r.content->'blocks'->0->>'body' = 'v2'
     )),
  1,
  'draft save writes a platform audit row with the new revision id'
);

-- 15. First publish moves the pointer.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c02","role":"authenticated"}';
SELECT is(
  (public.platform_publish_web_page(
    (SELECT page_id FROM s5_08_ref),
    (SELECT rev1 FROM s5_08_ref),
    NULL, FALSE
  )->>'published_revision_id'),
  (SELECT rev1::text FROM s5_08_ref),
  'first publish returns the published revision id'
);

RESET ROLE;
-- 16. Page pointer and revision status updated.
SELECT is(
  (SELECT count(*)::int
   FROM public.site_pages p
   JOIN public.site_page_revisions r ON r.id = p.published_revision_id
   WHERE p.slug = 's5-audited-page' AND r.status = 'published'
     AND r.content->'blocks'->0->>'body' = 'v1'),
  1,
  'publish sets the page pointer and marks the revision published'
);

-- 17. First publish audited with null before state.
SELECT is(
  (SELECT count(*)::int FROM public.platform_audit_logs
   WHERE action = 'platform_page_publish'
     AND resource_type = 'site_page'
     AND before_state->>'published_revision_id' IS NULL
     AND after_state->>'published_revision_id' = (
       SELECT published_revision_id::text FROM public.site_pages WHERE slug = 's5-audited-page'
     )),
  1,
  'first publish writes one platform audit row'
);

-- 18. Second publish with the current pointer archives the first revision.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c02","role":"authenticated"}';
SELECT is(
  (public.platform_publish_web_page(
    (SELECT page_id FROM s5_08_ref),
    (SELECT rev2 FROM s5_08_ref),
    (SELECT rev1 FROM s5_08_ref),
    TRUE
  )->>'published_revision_id'),
  (SELECT rev2::text FROM s5_08_ref),
  'second publish with matching expected pointer succeeds'
);

RESET ROLE;
SELECT is(
  (SELECT count(*)::int
   FROM public.site_pages p
   JOIN public.site_pages p2 ON p2.id = p.id
   JOIN public.site_page_revisions cur ON cur.id = p.published_revision_id
   JOIN public.site_page_revisions old ON old.page_id = p.id
   WHERE p.slug = 's5-audited-page' AND cur.status = 'published' AND cur.content->'blocks'->0->>'body' = 'v2'
     AND old.content->'blocks'->0->>'body' = 'v1' AND old.status = 'archived'),
  1,
  'second publish archives the previous revision'
);

-- 19. Stale expected pointer is refused.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c02","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_publish_web_page(
      (SELECT page_id FROM s5_08_ref),
      (SELECT rev2 FROM s5_08_ref),
      '00000000-0000-0000-0000-000000000000'::uuid,
      TRUE
    )$$,
  'P0003',
  NULL,
  'stale expected pointer is refused with pointer_conflict'
);

-- 20. Non-operator cannot save drafts.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000f5c03","role":"authenticated"}';
SELECT throws_ok(
  $$SELECT public.platform_save_web_page_draft(
      (SELECT page_id FROM s5_08_ref),
      '{"blocks":[]}'::jsonb
    )$$,
  '42501',
  NULL,
  'non-operator cannot save a draft on a platform page'
);

SELECT * FROM finish();
ROLLBACK;
