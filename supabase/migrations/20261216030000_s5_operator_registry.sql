-- S5-L6: audited platform-operator registry administration.
--
-- `platform_admins` is the installation-wide authority registry (T17). Until
-- now it could only be edited by hand with service-role/database access. This
-- migration adds two SECURITY DEFINER RPCs that an active platform operator
-- (verified from the registry itself) can call through the app:
--   * grant_platform_admin(user_id, reason) activates an operator row;
--   * set_platform_admin_status(user_id, status, reason) suspends, revokes or
--     reactivates an operator.
-- Both lock the registry while changing it, refuse to remove the last active
-- operator, and write a platform_audit_logs row in the same transaction
-- (fail closed). Direct table access stays denied to anon/authenticated.

CREATE OR REPLACE FUNCTION public.grant_platform_admin(
  p_user_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_prev public.platform_admins%ROWTYPE;
  v_new public.platform_admins%ROWTYPE;
  v_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_before JSONB;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id is required'
      USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'reason must be 300 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = p_user_id) THEN
    RAISE EXCEPTION 'target user has no profile'
      USING ERRCODE = 'P0002';
  END IF;

  LOCK TABLE public.platform_admins IN SHARE ROW EXCLUSIVE MODE;

  SELECT * INTO v_prev
  FROM public.platform_admins
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF FOUND THEN
    v_before := jsonb_build_object(
      'status', v_prev.status,
      'reason', v_prev.reason,
      'granted_by', v_prev.granted_by
    );
  ELSE
    v_before := NULL;
  END IF;

  INSERT INTO public.platform_admins (user_id, status, granted_by, reason, created_at, updated_at)
  VALUES (p_user_id, 'active', v_actor, v_reason, now(), now())
  ON CONFLICT (user_id) DO UPDATE
    SET status = 'active',
        granted_by = v_actor,
        reason = COALESCE(EXCLUDED.reason, public.platform_admins.reason),
        updated_at = now()
  RETURNING * INTO v_new;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'platform_admin_grant', 'platform_admin', v_new.user_id::text,
     v_before,
     jsonb_build_object(
       'status', v_new.status,
       'reason', v_new.reason,
       'granted_by', v_new.granted_by
     ));

  RETURN jsonb_build_object(
    'user_id', v_new.user_id,
    'status', v_new.status,
    'reason', v_new.reason,
    'granted_by', v_new.granted_by,
    'created_at', v_new.created_at,
    'updated_at', v_new.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_platform_admin_status(
  p_user_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_prev public.platform_admins%ROWTYPE;
  v_new public.platform_admins%ROWTYPE;
  v_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_other_active INTEGER;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('active', 'suspended', 'revoked') THEN
    RAISE EXCEPTION 'status must be one of: active, suspended, revoked'
      USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'reason must be 300 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  LOCK TABLE public.platform_admins IN SHARE ROW EXCLUSIVE MODE;

  SELECT * INTO v_prev
  FROM public.platform_admins
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'platform administrator not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_prev.status = 'active' AND p_status <> 'active' THEN
    SELECT count(*) INTO v_other_active
    FROM public.platform_admins
    WHERE status = 'active' AND user_id <> p_user_id;

    IF v_other_active = 0 THEN
      RAISE EXCEPTION 'cannot remove the last active platform administrator'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.platform_admins
  SET status = p_status,
      reason = COALESCE(v_reason, reason),
      updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO v_new;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state)
  VALUES
    (v_actor, 'platform_admin_status', 'platform_admin', v_new.user_id::text,
     jsonb_build_object('status', v_prev.status, 'reason', v_prev.reason),
     jsonb_build_object('status', v_new.status, 'reason', v_new.reason));

  RETURN jsonb_build_object(
    'user_id', v_new.user_id,
    'status', v_new.status,
    'reason', v_new.reason,
    'granted_by', v_new.granted_by,
    'created_at', v_new.created_at,
    'updated_at', v_new.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.grant_platform_admin(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_platform_admin_status(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grant_platform_admin(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_platform_admin_status(UUID, TEXT, TEXT) TO authenticated, service_role;
