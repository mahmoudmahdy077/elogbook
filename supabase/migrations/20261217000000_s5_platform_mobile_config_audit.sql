-- S5-L10: audited global mobile policy updates.
--
-- The global mobile maintenance/version floor toggle is the most operationally
-- important lever after deployment, yet until now an update only stored
-- `updated_by` on `platform_mobile_config` and left no audit trail.
--
-- `set_platform_mobile_config` verifies the caller is an active platform
-- administrator (from auth.uid()), locks the singleton row, applies the
-- validated policy, and writes a before/after row to `platform_audit_logs`
-- in the same transaction. Audit failure rolls the change back (fail closed).
-- Direct table privileges are unchanged: authenticated keeps SELECT only;
-- anon/authenticated cannot execute is revoked where needed.
--
-- destructive: no — one new function, no rows or tables changed.

CREATE OR REPLACE FUNCTION public.set_platform_mobile_config(
  p_maintenance_mode BOOLEAN DEFAULT false,
  p_maintenance_message TEXT DEFAULT NULL,
  p_min_app_version TEXT DEFAULT NULL,
  p_force_update BOOLEAN DEFAULT false,
  p_update_url TEXT DEFAULT NULL,
  p_announcement JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_prev public.platform_mobile_config%ROWTYPE;
  v_new public.platform_mobile_config%ROWTYPE;
  v_message TEXT := NULLIF(btrim(COALESCE(p_maintenance_message, '')), '');
  v_min_version TEXT := NULLIF(btrim(COALESCE(p_min_app_version, '')), '');
  v_update_url TEXT := NULLIF(btrim(COALESCE(p_update_url, '')), '');
  v_force BOOLEAN := COALESCE(p_force_update, FALSE);
  v_announcement JSONB := p_announcement;
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF v_message IS NOT NULL AND char_length(v_message) > 500 THEN
    RAISE EXCEPTION 'maintenance_message must be 500 characters or fewer'
      USING ERRCODE = '22023';
  END IF;
  IF v_min_version IS NOT NULL AND v_min_version !~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$' THEN
    RAISE EXCEPTION 'min_app_version must be x.y.z'
      USING ERRCODE = '22023';
  END IF;
  IF v_update_url IS NOT NULL AND (char_length(v_update_url) > 500 OR v_update_url !~ '^https://') THEN
    RAISE EXCEPTION 'update_url must be an https:// URL'
      USING ERRCODE = '22023';
  END IF;
  IF v_force AND v_min_version IS NULL THEN
    RAISE EXCEPTION 'A forced update needs min_app_version'
      USING ERRCODE = '22023';
  END IF;

  IF v_announcement IS NOT NULL THEN
    IF jsonb_typeof(v_announcement) <> 'object' THEN
      RAISE EXCEPTION 'announcement must be an object or null'
        USING ERRCODE = '22023';
    END IF;
    IF COALESCE(btrim(v_announcement->>'title'), '') = ''
       OR COALESCE(btrim(v_announcement->>'body'), '') = '' THEN
      RAISE EXCEPTION 'announcement title and body are required'
        USING ERRCODE = '22023';
    END IF;
    IF v_announcement->>'severity' IS NOT NULL
       AND v_announcement->>'severity' NOT IN ('info', 'warning', 'critical') THEN
      RAISE EXCEPTION 'announcement severity must be info, warning or critical'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT * INTO v_prev
  FROM public.platform_mobile_config
  WHERE id = TRUE
  FOR UPDATE;

  -- Keep the dismissal id stable while the announcement text is unchanged so
  -- editing an unrelated setting does not re-show the banner on every device.
  IF v_announcement IS NOT NULL
     AND v_prev.announcement IS NOT NULL
     AND jsonb_typeof(v_prev.announcement) = 'object'
     AND v_prev.announcement->>'title' = v_announcement->>'title'
     AND v_prev.announcement->>'body' = v_announcement->>'body'
     AND NULLIF(v_prev.announcement->>'id', '') IS NOT NULL THEN
    v_announcement := jsonb_set(v_announcement, '{id}', to_jsonb(v_prev.announcement->>'id'), TRUE);
  END IF;

  v_before := jsonb_build_object(
    'maintenance_mode', v_prev.maintenance_mode,
    'maintenance_message', v_prev.maintenance_message,
    'min_app_version', v_prev.min_app_version,
    'force_update', v_prev.force_update,
    'update_url', v_prev.update_url,
    'announcement', v_prev.announcement
  );

  UPDATE public.platform_mobile_config
  SET maintenance_mode = COALESCE(p_maintenance_mode, FALSE),
      maintenance_message = v_message,
      min_app_version = v_min_version,
      force_update = v_force,
      update_url = v_update_url,
      announcement = v_announcement,
      updated_by = v_actor,
      updated_at = now()
  WHERE id = TRUE
  RETURNING * INTO v_new;

  v_after := jsonb_build_object(
    'maintenance_mode', v_new.maintenance_mode,
    'maintenance_message', v_new.maintenance_message,
    'min_app_version', v_new.min_app_version,
    'force_update', v_new.force_update,
    'update_url', v_new.update_url,
    'announcement', v_new.announcement
  );

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'platform_mobile_config_update', 'platform_mobile_config', 'global',
     v_before, v_after);

  RETURN jsonb_build_object(
    'id', v_new.id,
    'maintenance_mode', v_new.maintenance_mode,
    'maintenance_message', v_new.maintenance_message,
    'min_app_version', v_new.min_app_version,
    'force_update', v_new.force_update,
    'update_url', v_new.update_url,
    'announcement', v_new.announcement,
    'updated_by', v_new.updated_by,
    'updated_at', v_new.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_platform_mobile_config(BOOLEAN, TEXT, TEXT, BOOLEAN, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_platform_mobile_config(BOOLEAN, TEXT, TEXT, BOOLEAN, TEXT, JSONB) TO authenticated, service_role;
