-- ============================================================================
-- 20261222000000_s5_tenant_targeted_announcements.sql (S5-L18)
--
-- Optional tenant targeting for platform web announcements:
--
--   * platform_web_announcements gains a nullable tenant_id (NULL = all
--     tenants / platform-wide). Deleting a tenant removes its announcements.
--   * get_active_web_announcements() stays the root banner read and now
--     returns platform-wide rows only (tenant_id IS NULL).
--   * get_active_web_announcements_for_tenant(p_tenant_slug) returns live
--     platform-wide rows plus rows targeted at that tenant slug, same
--     severity ordering and limit 5, and never exposes tenant/actor ids.
--   * save_platform_web_announcement() gains p_tenant_id, validates the
--     tenant exists, and records tenant_id in the before/after audit rows.
--     The old 8-argument signature is dropped so no unvalidated overload
--     remains; the new 9-argument signature keeps p_tenant_id last with a
--     default so existing positional callers stay valid.
--
-- destructive: no — additive column/function; old save signature replaced
-- atomically by the expanded signature.
-- ============================================================================

ALTER TABLE public.platform_web_announcements
  ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_platform_web_announcements_tenant
  ON public.platform_web_announcements (tenant_id, active, starts_at, expires_at)
  WHERE tenant_id IS NOT NULL;

-- Root banner: platform-wide live announcements only.
CREATE OR REPLACE FUNCTION public.get_active_web_announcements()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'title', a.title,
          'body', a.body,
          'severity', a.severity,
          'starts_at', a.starts_at,
          'expires_at', a.expires_at
        )
        ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
                 a.created_at DESC
      )
      FROM (
        SELECT a.id, a.title, a.body, a.severity, a.starts_at, a.expires_at, a.created_at
        FROM public.platform_web_announcements a
        WHERE a.active = TRUE
          AND a.tenant_id IS NULL
          AND a.starts_at <= now()
          AND (a.expires_at IS NULL OR a.expires_at > now())
        ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
                 a.created_at DESC
        LIMIT 5
      ) a
    ),
    '[]'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_active_web_announcements() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_web_announcements() TO anon, authenticated, service_role;

-- Tenant-aware read: platform-wide plus rows targeted at the given slug.
-- Unknown/null slugs simply return platform-wide rows. Output allowlist keeps
-- the same fields as the root RPC (no tenant_id, no actor ids).
CREATE OR REPLACE FUNCTION public.get_active_web_announcements_for_tenant(p_tenant_slug TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'title', a.title,
          'body', a.body,
          'severity', a.severity,
          'starts_at', a.starts_at,
          'expires_at', a.expires_at
        )
        ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
                 a.created_at DESC
      )
      FROM (
        SELECT a.id, a.title, a.body, a.severity, a.starts_at, a.expires_at, a.created_at
        FROM public.platform_web_announcements a
        LEFT JOIN public.tenants t ON t.id = a.tenant_id
        WHERE a.active = TRUE
          AND a.starts_at <= now()
          AND (a.expires_at IS NULL OR a.expires_at > now())
          AND (
            a.tenant_id IS NULL
            OR (p_tenant_slug IS NOT NULL AND t.slug = p_tenant_slug)
          )
        ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
                 a.created_at DESC
        LIMIT 5
      ) a
    ),
    '[]'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_active_web_announcements_for_tenant(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_web_announcements_for_tenant(TEXT) TO anon, authenticated, service_role;

-- Replace the 8-argument save function with the 9-argument version that adds
-- p_tenant_id, so no old overload without tenant validation or auditing stays
-- callable.
DROP FUNCTION IF EXISTS public.save_platform_web_announcement(
  UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ, UUID
);

CREATE OR REPLACE FUNCTION public.save_platform_web_announcement(
  p_id UUID DEFAULT NULL,
  p_title TEXT DEFAULT NULL,
  p_body TEXT DEFAULT NULL,
  p_severity TEXT DEFAULT 'info',
  p_active BOOLEAN DEFAULT TRUE,
  p_starts_at TIMESTAMPTZ DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_actor UUID DEFAULT NULL,
  p_tenant_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev public.platform_web_announcements%ROWTYPE;
  v_new public.platform_web_announcements%ROWTYPE;
  v_title TEXT := btrim(COALESCE(p_title, ''));
  v_body TEXT := btrim(COALESCE(p_body, ''));
  v_starts_at TIMESTAMPTZ := COALESCE(p_starts_at, now());
  v_now TIMESTAMPTZ := now();
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = p_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_tenant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.tenants t
    WHERE t.id = p_tenant_id
  ) THEN
    RAISE EXCEPTION 'tenant not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF char_length(v_title) < 1 OR char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'title must be 1 to 120 characters'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) < 1 OR char_length(v_body) > 1000 THEN
    RAISE EXCEPTION 'body must be 1 to 1000 characters'
      USING ERRCODE = '22023';
  END IF;
  IF p_severity IS NULL OR p_severity NOT IN ('info', 'warning', 'critical') THEN
    RAISE EXCEPTION 'severity must be one of: info, warning, critical'
      USING ERRCODE = '22023';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_prev
    FROM public.platform_web_announcements
    WHERE id = p_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'announcement not found'
        USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF p_expires_at IS NOT NULL AND p_expires_at <= v_starts_at THEN
    RAISE EXCEPTION 'expires_at must be after starts_at'
      USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.platform_web_announcements
      (title, body, severity, active, starts_at, expires_at, tenant_id, revision,
       created_by, updated_by, created_at, updated_at)
    VALUES
      (v_title, v_body, p_severity, COALESCE(p_active, TRUE), v_starts_at, p_expires_at, p_tenant_id, 1,
       p_actor, p_actor, v_now, v_now)
    RETURNING * INTO v_new;

    v_before := NULL;
    INSERT INTO public.platform_audit_logs
      (actor_user_id, action, resource_type, resource_id, before_state, after_state)
    VALUES
      (p_actor, 'web_announcement_create', 'platform_web_announcement', v_new.id::text,
       NULL,
       jsonb_build_object(
         'title', v_new.title, 'body', v_new.body, 'severity', v_new.severity,
         'active', v_new.active, 'starts_at', v_new.starts_at,
         'expires_at', v_new.expires_at, 'revision', v_new.revision,
         'tenant_id', v_new.tenant_id
       ));
  ELSE
    UPDATE public.platform_web_announcements
    SET title = v_title,
        body = v_body,
        severity = p_severity,
        active = COALESCE(p_active, TRUE),
        starts_at = v_starts_at,
        expires_at = p_expires_at,
        tenant_id = p_tenant_id,
        revision = v_prev.revision + 1,
        updated_by = p_actor,
        updated_at = v_now
    WHERE id = p_id
    RETURNING * INTO v_new;

    v_before := jsonb_build_object(
      'title', v_prev.title, 'body', v_prev.body, 'severity', v_prev.severity,
      'active', v_prev.active, 'starts_at', v_prev.starts_at,
      'expires_at', v_prev.expires_at, 'revision', v_prev.revision,
      'tenant_id', v_prev.tenant_id
    );
    INSERT INTO public.platform_audit_logs
      (actor_user_id, action, resource_type, resource_id, before_state, after_state)
    VALUES
      (p_actor, 'web_announcement_update', 'platform_web_announcement', v_new.id::text,
       v_before,
       jsonb_build_object(
         'title', v_new.title, 'body', v_new.body, 'severity', v_new.severity,
         'active', v_new.active, 'starts_at', v_new.starts_at,
         'expires_at', v_new.expires_at, 'revision', v_new.revision,
         'tenant_id', v_new.tenant_id
       ));
  END IF;

  RETURN jsonb_build_object(
    'id', v_new.id,
    'title', v_new.title,
    'body', v_new.body,
    'severity', v_new.severity,
    'active', v_new.active,
    'starts_at', v_new.starts_at,
    'expires_at', v_new.expires_at,
    'revision', v_new.revision,
    'tenant_id', v_new.tenant_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_platform_web_announcement(UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_platform_web_announcement(UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ, UUID, UUID) TO service_role;
