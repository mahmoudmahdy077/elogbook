-- S1-L33: atomic, tenant-audited role assignment.
--
-- `POST /api/[tenant]/admin/assign-role` previously read the target through
-- the service-role client, checked "last institution admin" with a separate
-- count query, updated `profiles.role` via service role, and inserted the
-- `assign_role` `audit_logs` row best-effort (error ignored). A failed audit
-- write still changed the role, and two concurrent demotions could race past
-- the last-admin count and strand a tenant without an admin.
--
-- `assign_tenant_role` re-checks active institution-admin/admin authority of
-- an active tenant from auth.uid(), validates the destination role, locks the
-- tenant row (serialises role changes per tenant) and the target profile,
-- enforces the admin-destination and last-institution-admin guards, updates
-- the role, and writes the before/after `audit_logs` row (`assign_role`) in
-- the same transaction (audit failure rolls the role change back / fail
-- closed). Existing profile triggers still bump auth_epoch and enforce MFA.
--
-- destructive: no — one new function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.assign_tenant_role(
  p_profile_id UUID,
  p_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_actor_profile public.profiles%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_other_admins INTEGER;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'active institution admin required'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_actor_profile
  FROM public.profiles
  WHERE user_id = v_actor
  LIMIT 1;

  IF NOT FOUND
     OR v_actor_profile.status IS DISTINCT FROM 'active'
     OR v_actor_profile.role NOT IN ('institution_admin', 'admin') THEN
    RAISE EXCEPTION 'active institution admin required'
      USING ERRCODE = '42501';
  END IF;

  IF p_role IS NULL
     OR p_role NOT IN ('resident', 'supervisor', 'director', 'institution_admin', 'admin') THEN
    RAISE EXCEPTION 'invalid role'
      USING ERRCODE = '22023';
  END IF;

  IF p_role = 'admin' AND v_actor_profile.role <> 'admin' THEN
    RAISE EXCEPTION 'Only admins can assign the admin role.'
      USING ERRCODE = '42501';
  END IF;

  -- Serialise role changes in the tenant so the last-admin count below cannot
  -- race with another concurrent assignment.
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_actor_profile.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_tenant.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'tenant is not active'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_target
  FROM public.profiles
  WHERE id = p_profile_id
    AND tenant_id = v_actor_profile.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_target.role = 'institution_admin' AND p_role <> 'institution_admin' THEN
    SELECT count(*) INTO v_other_admins
    FROM public.profiles
    WHERE tenant_id = v_actor_profile.tenant_id
      AND role = 'institution_admin'
      AND id <> v_target.id;

    IF v_other_admins = 0 THEN
      RAISE EXCEPTION 'Cannot remove the last institution admin of this tenant'
        USING ERRCODE = 'P0003';
    END IF;
  END IF;

  IF v_target.role = p_role THEN
    RETURN jsonb_build_object(
      'profile_id', v_target.id,
      'user_id', v_target.user_id,
      'tenant_id', v_target.tenant_id,
      'role', v_target.role,
      'previous_role', v_target.role,
      'unchanged', true
    );
  END IF;

  UPDATE public.profiles
  SET role = p_role,
      updated_at = now()
  WHERE id = v_target.id;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_target.tenant_id, v_actor, 'assign_role', 'profiles', v_target.id,
     jsonb_build_object(
       'before', jsonb_build_object('role', v_target.role),
       'after', jsonb_build_object('role', p_role)
    ));

  RETURN jsonb_build_object(
    'profile_id', v_target.id,
    'user_id', v_target.user_id,
    'tenant_id', v_target.tenant_id,
    'role', p_role,
    'previous_role', v_target.role,
    'unchanged', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.assign_tenant_role(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_tenant_role(UUID, TEXT) TO authenticated, service_role;
