-- ============================================================================
-- 20261215000000_web_announcements.sql (S5-L2, stacked on S5-L1)
--
-- Audited platform-wide WEB announcements. Before this, announcements existed
-- only inside the mobile app config JSON. This adds short-lived banners all
-- web users see at the top of the page:
--
--   * platform_web_announcements — title, body, severity, active flag,
--     optional starts_at/expires_at.
--   * Writes go through save_platform_web_announcement(), which checks the
--     actor is an active platform admin, inserts/updates the row, and writes
--     a before/after row to platform_audit_logs (created in S5-L1) in one
--     transaction. Audit failure rolls the change back (fail closed).
--   * get_active_web_announcements() publicly returns only currently live
--     announcements (active, started, not expired), max 5, highest severity
--     first. No operator ids are exposed.
--
-- No direct table access is granted to anon/authenticated; RLS is enabled
-- with no policies. Reads/writes go through the RPCs or service_role.
--
-- destructive: no — new table only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_web_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT platform_web_announcements_title_len
    CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT platform_web_announcements_body_len
    CHECK (char_length(body) BETWEEN 1 AND 1000),
  CONSTRAINT platform_web_announcements_window
    CHECK (expires_at IS NULL OR expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_platform_web_announcements_live
  ON public.platform_web_announcements (active, starts_at, expires_at);

ALTER TABLE public.platform_web_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_web_announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.platform_web_announcements TO service_role;

-- Public read of live announcements only. Ordering: critical, warning, info,
-- then newest. Malformed or expired rows cannot leak.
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
        SELECT *
        FROM public.platform_web_announcements a
        WHERE a.active = TRUE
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

-- Audited create/update. p_id NULL creates a new announcement; otherwise the
-- existing row is updated. Platform admin check is enforced here as well as in
-- the route (defense in depth for service-role callers).
CREATE OR REPLACE FUNCTION public.save_platform_web_announcement(
  p_id UUID DEFAULT NULL,
  p_title TEXT DEFAULT NULL,
  p_body TEXT DEFAULT NULL,
  p_severity TEXT DEFAULT 'info',
  p_active BOOLEAN DEFAULT TRUE,
  p_starts_at TIMESTAMPTZ DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_actor UUID DEFAULT NULL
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
      (title, body, severity, active, starts_at, expires_at, revision,
       created_by, updated_by, created_at, updated_at)
    VALUES
      (v_title, v_body, p_severity, COALESCE(p_active, TRUE), v_starts_at, p_expires_at, 1,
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
         'expires_at', v_new.expires_at, 'revision', v_new.revision
       ));
  ELSE
    UPDATE public.platform_web_announcements
    SET title = v_title,
        body = v_body,
        severity = p_severity,
        active = COALESCE(p_active, TRUE),
        starts_at = v_starts_at,
        expires_at = p_expires_at,
        revision = v_prev.revision + 1,
        updated_by = p_actor,
        updated_at = v_now
    WHERE id = p_id
    RETURNING * INTO v_new;

    v_before := jsonb_build_object(
      'title', v_prev.title, 'body', v_prev.body, 'severity', v_prev.severity,
      'active', v_prev.active, 'starts_at', v_prev.starts_at,
      'expires_at', v_prev.expires_at, 'revision', v_prev.revision
    );
    INSERT INTO public.platform_audit_logs
      (actor_user_id, action, resource_type, resource_id, before_state, after_state)
    VALUES
      (p_actor, 'web_announcement_update', 'platform_web_announcement', v_new.id::text,
       v_before,
       jsonb_build_object(
         'title', v_new.title, 'body', v_new.body, 'severity', v_new.severity,
         'active', v_new.active, 'starts_at', v_new.starts_at,
         'expires_at', v_new.expires_at, 'revision', v_new.revision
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
    'revision', v_new.revision
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_platform_web_announcement(UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_platform_web_announcement(UUID, TEXT, TEXT, TEXT, BOOLEAN, TIMESTAMPTZ, TIMESTAMPTZ, UUID) TO service_role;
