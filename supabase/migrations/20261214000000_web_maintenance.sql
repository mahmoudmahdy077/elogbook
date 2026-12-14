-- ============================================================================
-- 20261214000000_web_maintenance.sql (S5-L1)
--
-- Platform-wide WEB maintenance / read-only mode with an append-only audit
-- trail and revision history.
--
-- Before this migration maintenance existed only for the mobile app
-- (platform_mobile_config + tenant mobile_app_config, merged in the app). This
-- adds a separate web control so mobile config merging is untouched:
--
--   * platform_web_maintenance — singleton current state (mode, message,
--     optional expiry, revision). mode is off | read_only | full.
--   * platform_web_maintenance_revisions — append-only history of changes.
--   * platform_audit_logs — platform-scoped audit trail (audit_logs requires a
--     tenant_id, which a platform-wide switch has no tenant for).
--
-- Enforcement: apps/web middleware reads get_web_maintenance_state() (public,
-- read-only RPC restricted to non-sensitive fields) and blocks pages/APIs
-- centrally. Writes go through set_platform_web_maintenance(), which checks
-- the actor is an active platform admin, updates the singleton, appends a
-- revision, and inserts the audit row IN ONE TRANSACTION. If the audit insert
-- fails the whole change rolls back (fail closed).
--
-- No direct table access is granted to anon/authenticated; RLS is enabled with
-- no policies. service_role bypasses RLS and is the only direct caller.
--
-- destructive: no — new tables + seed row only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_web_maintenance (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  mode TEXT NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'read_only', 'full')),
  message TEXT,
  expires_at TIMESTAMPTZ,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT platform_web_maintenance_message_len
    CHECK (message IS NULL OR char_length(message) <= 500)
);

CREATE TABLE IF NOT EXISTS public.platform_web_maintenance_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  revision INTEGER NOT NULL UNIQUE CHECK (revision >= 0),
  mode TEXT NOT NULL CHECK (mode IN ('off', 'read_only', 'full')),
  message TEXT,
  expires_at TIMESTAMPTZ,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  before_state JSONB NOT NULL,
  after_state JSONB NOT NULL,
  CONSTRAINT platform_web_maintenance_revisions_message_len
    CHECK (message IS NULL OR char_length(message) <= 500)
);

CREATE TABLE IF NOT EXISTS public.platform_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  before_state JSONB,
  after_state JSONB,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_logs_created_at
  ON public.platform_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_logs_action
  ON public.platform_audit_logs (action, created_at DESC);

INSERT INTO public.platform_web_maintenance (id)
VALUES (TRUE)
ON CONFLICT (id) DO NOTHING;

-- RLS: enabled, no policies. anon/authenticated write or read nothing directly;
-- the SECURITY DEFINER RPCs below are the only non-service-role surface.
ALTER TABLE public.platform_web_maintenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_web_maintenance_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_web_maintenance FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_web_maintenance_revisions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.platform_web_maintenance TO service_role;
GRANT SELECT, INSERT ON public.platform_web_maintenance_revisions TO service_role;
REVOKE UPDATE, DELETE ON public.platform_audit_logs FROM service_role;
GRANT SELECT, INSERT ON public.platform_audit_logs TO service_role;

-- platform_audit_logs is append-only, mirroring audit_logs (00051).
CREATE OR REPLACE FUNCTION public.reject_platform_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION
    'platform_audit_logs is append-only: % is not permitted', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS trg_reject_platform_audit_update ON public.platform_audit_logs;
DROP TRIGGER IF EXISTS trg_reject_platform_audit_delete ON public.platform_audit_logs;
CREATE TRIGGER trg_reject_platform_audit_update
  BEFORE UPDATE ON public.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.reject_platform_audit_mutation();
CREATE TRIGGER trg_reject_platform_audit_delete
  BEFORE DELETE ON public.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.reject_platform_audit_mutation();

-- Public read of the effective state. Expired windows report off without
-- needing a cleanup job. Only non-sensitive fields are returned; updated_by is
-- deliberately omitted so signed-out clients cannot enumerate operator ids.
CREATE OR REPLACE FUNCTION public.get_web_maintenance_state()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'mode', CASE
          WHEN m.expires_at IS NOT NULL AND m.expires_at <= now() THEN 'off'
          ELSE m.mode
        END,
        'message', CASE
          WHEN m.expires_at IS NOT NULL AND m.expires_at <= now() THEN NULL
          ELSE m.message
        END,
        'expires_at', m.expires_at,
        'revision', m.revision
      )
      FROM public.platform_web_maintenance m
      WHERE m.id = TRUE
    ),
    '{"mode":"off","message":null,"expires_at":null,"revision":0}'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_web_maintenance_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_web_maintenance_state() TO anon, authenticated, service_role;

-- Audited write. SECURITY DEFINER keeps direct table privileges off the
-- service API; the actor must be an active platform_admins row on top of the
-- route's requirePlatformAdmin check.
CREATE OR REPLACE FUNCTION public.set_platform_web_maintenance(
  p_mode TEXT,
  p_message TEXT DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_actor UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev public.platform_web_maintenance%ROWTYPE;
  v_new public.platform_web_maintenance%ROWTYPE;
  v_message TEXT;
  v_expires_at TIMESTAMPTZ;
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

  IF p_mode IS NULL OR p_mode NOT IN ('off', 'read_only', 'full') THEN
    RAISE EXCEPTION 'mode must be one of: off, read_only, full'
      USING ERRCODE = '22023';
  END IF;

  v_message := NULLIF(btrim(COALESCE(p_message, '')), '');
  IF v_message IS NOT NULL AND char_length(v_message) > 500 THEN
    RAISE EXCEPTION 'message must be 500 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  IF p_mode = 'off' THEN
    v_message := NULL;
    v_expires_at := NULL;
  ELSE
    v_expires_at := p_expires_at;
    IF v_expires_at IS NOT NULL AND v_expires_at <= v_now THEN
      RAISE EXCEPTION 'expires_at must be in the future'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.platform_web_maintenance (id)
  VALUES (TRUE)
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_prev
  FROM public.platform_web_maintenance
  WHERE id = TRUE
  FOR UPDATE;

  UPDATE public.platform_web_maintenance
  SET mode = p_mode,
      message = v_message,
      expires_at = v_expires_at,
      revision = v_prev.revision + 1,
      updated_by = p_actor,
      updated_at = v_now
  WHERE id = TRUE
  RETURNING * INTO v_new;

  v_before := jsonb_build_object(
    'mode', v_prev.mode,
    'message', v_prev.message,
    'expires_at', v_prev.expires_at,
    'revision', v_prev.revision
  );
  v_after := jsonb_build_object(
    'mode', v_new.mode,
    'message', v_new.message,
    'expires_at', v_new.expires_at,
    'revision', v_new.revision
  );

  INSERT INTO public.platform_web_maintenance_revisions
    (revision, mode, message, expires_at, changed_by, changed_at, before_state, after_state)
  VALUES
    (v_new.revision, v_new.mode, v_new.message, v_new.expires_at, p_actor, v_now, v_before, v_after);

  -- Fail closed: if this insert raises, the update and revision roll back too.
  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (p_actor, 'web_maintenance_update', 'platform_web_maintenance', 'singleton', v_before, v_after);

  RETURN jsonb_build_object(
    'mode', v_new.mode,
    'message', v_new.message,
    'expires_at', v_new.expires_at,
    'revision', v_new.revision
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_platform_web_maintenance(TEXT, TEXT, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_platform_web_maintenance(TEXT, TEXT, TIMESTAMPTZ, UUID) TO service_role;
