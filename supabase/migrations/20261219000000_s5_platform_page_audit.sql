-- S5-L13: transactional platform audit for global editorial pages.
--
-- Platform page create/draft/publish previously wrote best-effort tenant
-- `audit_logs` rows (create/publish) or nothing at all (draft saves), so
-- changes to installation-wide public pages were missing from the platform
-- audit trail and not atomic with the mutation. These three SECURITY DEFINER
-- RPCs re-check active platform-admin authority from auth.uid(), constrain the
-- page to scope = 'platform', mutate page/revision rows, and write a
-- before/after `platform_audit_logs` row in the same transaction (fail closed).
--
-- Content validation stays in the application layer (validatePageContent);
-- the RPCs enforce structural JSON and identity/authority invariants.
--
-- destructive: no — three new functions; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.platform_create_web_page(
  p_slug TEXT,
  p_locale TEXT DEFAULT 'en',
  p_content JSONB DEFAULT '{"blocks":[]}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_slug TEXT := btrim(COALESCE(p_slug, ''));
  v_locale TEXT := COALESCE(NULLIF(btrim(COALESCE(p_locale, '')), ''), 'en');
  v_content JSONB := COALESCE(p_content, '{"blocks":[]}'::jsonb);
  v_page public.site_pages%ROWTYPE;
  v_rev_id UUID;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_slug) > 80 THEN
    RAISE EXCEPTION 'slug must be lowercase alphanumeric with dashes'
      USING ERRCODE = '22023';
  END IF;
  IF v_locale !~ '^[a-z]{2}(-[A-Z]{2})?$' THEN
    RAISE EXCEPTION 'locale must look like en or en-US'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_content) <> 'object' THEN
    RAISE EXCEPTION 'content must be an object'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.site_pages (scope, tenant_id, slug, locale)
  VALUES ('platform', NULL, v_slug, v_locale)
  RETURNING * INTO v_page;

  INSERT INTO public.site_page_revisions (page_id, content, status, author_id)
  VALUES (v_page.id, v_content, 'draft', v_actor)
  RETURNING id INTO v_rev_id;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata)
  VALUES
    (v_actor, 'platform_page_create', 'site_page', v_page.id::text, NULL,
     jsonb_build_object(
       'page', jsonb_build_object('id', v_page.id, 'slug', v_page.slug, 'locale', v_page.locale),
       'revision_id', v_rev_id
     ),
     jsonb_build_object('slug', v_slug, 'locale', v_locale));

  RETURN jsonb_build_object(
    'page', jsonb_build_object('id', v_page.id, 'slug', v_page.slug, 'locale', v_page.locale),
    'revision', jsonb_build_object('id', v_rev_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_save_web_page_draft(
  p_page_id UUID,
  p_content JSONB DEFAULT '{"blocks":[]}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_content JSONB := COALESCE(p_content, '{"blocks":[]}'::jsonb);
  v_page public.site_pages%ROWTYPE;
  v_rev_id UUID;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_page_id IS NULL THEN
    RAISE EXCEPTION 'Page id is required'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_content) <> 'object' THEN
    RAISE EXCEPTION 'content must be an object'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_page
  FROM public.site_pages
  WHERE id = p_page_id AND scope = 'platform'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Page not found'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.site_page_revisions (page_id, content, status, author_id)
  VALUES (p_page_id, v_content, 'draft', v_actor)
  RETURNING id INTO v_rev_id;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata)
  VALUES
    (v_actor, 'platform_page_update', 'site_page', p_page_id::text,
     jsonb_build_object('published_revision_id', v_page.published_revision_id),
     jsonb_build_object('revision_id', v_rev_id, 'slug', v_page.slug, 'locale', v_page.locale),
     jsonb_build_object('draft', TRUE));

  RETURN jsonb_build_object('revision', jsonb_build_object('id', v_rev_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_publish_web_page(
  p_page_id UUID,
  p_revision_id UUID,
  p_expected_pointer UUID DEFAULT NULL,
  p_expectation_set BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_page public.site_pages%ROWTYPE;
  v_rev_page UUID;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_page_id IS NULL OR p_revision_id IS NULL THEN
    RAISE EXCEPTION 'Page id and revision id are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_page
  FROM public.site_pages
  WHERE id = p_page_id AND scope = 'platform'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Page not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(p_expectation_set, FALSE)
     AND (v_page.published_revision_id IS DISTINCT FROM p_expected_pointer) THEN
    RAISE EXCEPTION 'pointer_conflict' USING ERRCODE = 'P0003';
  END IF;

  SELECT page_id INTO v_rev_page
  FROM public.site_page_revisions
  WHERE id = p_revision_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'revision_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_rev_page IS DISTINCT FROM p_page_id THEN
    RAISE EXCEPTION 'revision_mismatch' USING ERRCODE = 'P0004';
  END IF;

  IF v_page.published_revision_id IS NOT NULL
     AND v_page.published_revision_id IS DISTINCT FROM p_revision_id THEN
    UPDATE public.site_page_revisions
    SET status = 'archived'
    WHERE id = v_page.published_revision_id;
  END IF;

  UPDATE public.site_page_revisions
  SET status = 'published'
  WHERE id = p_revision_id;

  UPDATE public.site_pages
  SET published_revision_id = p_revision_id, updated_at = NOW()
  WHERE id = p_page_id;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'platform_page_publish', 'site_page', p_page_id::text,
     jsonb_build_object('published_revision_id', v_page.published_revision_id),
     jsonb_build_object(
       'published_revision_id', p_revision_id,
       'slug', v_page.slug,
       'locale', v_page.locale
     ));

  RETURN jsonb_build_object('published_revision_id', p_revision_id);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_create_web_page(TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_save_web_page_draft(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.platform_publish_web_page(UUID, UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_create_web_page(TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_save_web_page_draft(UUID, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_publish_web_page(UUID, UUID, UUID, BOOLEAN) TO authenticated, service_role;
