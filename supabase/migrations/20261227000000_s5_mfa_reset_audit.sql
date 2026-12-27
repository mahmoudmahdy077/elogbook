-- S5-L29: platform MFA reset completes atomically with its audit records.
--
-- `POST /api/platform/users/[id]/mfa-reset` removed authenticator factors via
-- GoTrue, bumped the auth epoch through a service-role RPC and then inserted a
-- tenant `audit_logs` row best-effort (the insert error was ignored). The
-- reset never appeared in `platform_audit_logs` / the /platform audit trail,
-- and an audit or epoch failure could leave the reset unaudited.
--
-- `complete_platform_mfa_reset` verifies the caller is an active platform
-- administrator (from auth.uid()), validates the profile, factor count and
-- reason, bumps the target's auth epoch, and writes the tenant `audit_logs`
-- row and one `platform_audit_logs` mfa_factor_reset row in the same
-- transaction (audit failure rolls the epoch bump and both rows back / fail
-- closed). GoTrue factor deletion itself stays in the route because it is an
-- external admin API call.
--
-- destructive: no — one new function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.complete_platform_mfa_reset(
  p_profile_id UUID,
  p_factors_removed INTEGER,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_reason TEXT := btrim(COALESCE(p_reason, ''));
  v_target public.profiles%ROWTYPE;
  v_epoch_before INTEGER;
  v_epoch_after INTEGER;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_profile_id IS NULL THEN
    RAISE EXCEPTION 'profile id is required'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'reason must be at least 3 characters'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'reason must be 300 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  IF p_factors_removed IS NULL
     OR p_factors_removed < 0
     OR p_factors_removed > 100 THEN
    RAISE EXCEPTION 'factors_removed must be between 0 and 100'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_profile_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found'
      USING ERRCODE = 'P0002';
  END IF;

  v_epoch_before := COALESCE(v_target.auth_epoch, 0);
  v_epoch_after := public.bump_auth_epoch(v_target.user_id);

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata)
  VALUES
    (v_actor, 'mfa_factor_reset', 'profiles', v_target.id::text,
     jsonb_build_object(
       'role', v_target.role,
       'status', v_target.status,
       'auth_epoch', v_epoch_before
     ),
     jsonb_build_object(
       'factors_removed', p_factors_removed,
       'reenroll', true,
       'auth_epoch', v_epoch_after
     ),
     jsonb_build_object(
       'reason', v_reason,
       'tenant_id', v_target.tenant_id,
       'target_user_id', v_target.user_id,
       'target_role', v_target.role
     ));

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_target.tenant_id, v_actor, 'mfa_factor_reset', 'profiles', v_target.id,
     jsonb_build_object(
       'reason', v_reason,
       'factors_removed', p_factors_removed,
       'target_role', v_target.role
     ));

  RETURN jsonb_build_object(
    'factors_removed', p_factors_removed,
    'reenroll', true,
    'auth_epoch', v_epoch_after
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_platform_mfa_reset(UUID, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_platform_mfa_reset(UUID, INTEGER, TEXT) TO authenticated, service_role;
