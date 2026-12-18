-- ============================================================================
-- 20261220000000_s5_platform_web_feature_flags.sql (S5-L14)
--
-- Platform-wide web module switches. Tenant admins already control optional
-- web modules per institution (`tenant_settings.features.web_modules`, S1-L10),
-- but a platform operator had no way to switch a module off installation-wide
-- after a deploy (incident, bad release, maintenance window).
--
--   * platform_web_feature_flags — one row per allowlisted module key
--     (reflections, milestones, benchmarks, compliance, duty_hours). A missing
--     row means enabled, so deployments never hide core functionality by
--     accident.
--   * get_platform_web_feature_flags() — read-only RPC returning the stored
--     flags as JSON; tenant layouts and module pages combine it with the
--     tenant's own settings (tenant enabled AND platform enabled).
--   * set_platform_web_feature_flag() — checks the actor is an active platform
--     admin from auth.uid(), validates the key/boolean/reason, locks the table,
--     upserts the row, and appends a before/after platform_audit_logs row in
--     the same transaction (fail closed).
--
-- No direct table access is granted to anon/authenticated; RLS is enabled
-- with no policies. Reads/writes go through the RPCs or service_role.
--
-- destructive: no — new table + functions only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_web_feature_flags (
  module_key TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT platform_web_feature_flags_key_allowlist CHECK (
    module_key IN ('reflections', 'milestones', 'benchmarks', 'compliance', 'duty_hours')
  )
);

ALTER TABLE public.platform_web_feature_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_web_feature_flags FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.platform_web_feature_flags TO service_role;

CREATE OR REPLACE FUNCTION public.get_platform_web_feature_flags()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('module_key', f.module_key, 'enabled', f.enabled)
      ORDER BY f.module_key
    ),
    '[]'::jsonb
  )
  FROM public.platform_web_feature_flags f;
$$;

REVOKE ALL ON FUNCTION public.get_platform_web_feature_flags() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_platform_web_feature_flags() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_platform_web_feature_flag(
  p_module_key TEXT,
  p_enabled BOOLEAN,
  p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_key TEXT := btrim(COALESCE(p_module_key, ''));
  v_reason TEXT := btrim(COALESCE(p_reason, ''));
  v_prev_enabled BOOLEAN := TRUE;
  v_prev public.platform_web_feature_flags%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF v_key NOT IN ('reflections', 'milestones', 'benchmarks', 'compliance', 'duty_hours') THEN
    RAISE EXCEPTION 'unknown module: %', v_key
      USING ERRCODE = '22023';
  END IF;
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'enabled must be true or false'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'reason must be 300 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  LOCK TABLE public.platform_web_feature_flags IN EXCLUSIVE MODE;

  SELECT * INTO v_prev
  FROM public.platform_web_feature_flags
  WHERE module_key = v_key;
  IF FOUND THEN
    v_prev_enabled := v_prev.enabled;
  END IF;

  INSERT INTO public.platform_web_feature_flags (module_key, enabled, updated_by, updated_at)
  VALUES (v_key, p_enabled, v_actor, now())
  ON CONFLICT (module_key) DO UPDATE
    SET enabled = EXCLUDED.enabled,
        updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'platform_web_feature_flag_update', 'platform_web_feature_flag', v_key,
     jsonb_build_object('module_key', v_key, 'enabled', v_prev_enabled),
     jsonb_build_object('module_key', v_key, 'enabled', p_enabled, 'reason', v_reason));

  RETURN jsonb_build_object('module_key', v_key, 'enabled', p_enabled);
END;
$$;

REVOKE ALL ON FUNCTION public.set_platform_web_feature_flag(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_platform_web_feature_flag(TEXT, BOOLEAN, TEXT) TO authenticated, service_role;
