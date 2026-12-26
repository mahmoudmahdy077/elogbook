-- S5-L27: atomic platform-audited tenant lifecycle changes.
--
-- Tenant suspend/reactivate/archive previously updated `tenants` through the
-- service-role client and then inserted a tenant `audit_logs` row best-effort
-- (the insert error was ignored), so a failed audit write still changed the
-- tenant and the change never appeared in the platform audit trail.
--
-- `set_tenant_lifecycle_status` verifies the caller is an active platform
-- administrator (from auth.uid()), locks the tenant row, enforces optional
-- optimistic concurrency, updates the lifecycle fields, and writes a
-- before/after row to `platform_audit_logs` in the same transaction (audit
-- failure rolls the change back / fail closed).
--
-- destructive: no — one new function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.set_tenant_lifecycle_status(
  p_tenant_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL,
  p_expectation_set BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_prev public.tenants%ROWTYPE;
  v_new public.tenants%ROWTYPE;
  v_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'tenant id is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('active', 'suspended', 'archived') THEN
    RAISE EXCEPTION 'status must be one of: active, suspended, archived'
      USING ERRCODE = '22023';
  END IF;

  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'reason must be 300 characters or fewer'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prev
  FROM public.tenants
  WHERE id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(p_expectation_set, FALSE)
     AND v_prev.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'tenant_conflict'
      USING ERRCODE = 'P0003';
  END IF;

  UPDATE public.tenants
  SET status = p_status,
      status_changed_at = now(),
      status_reason = v_reason
  WHERE id = p_tenant_id
  RETURNING * INTO v_new;

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata)
  VALUES
    (v_actor, 'tenant_status_change', 'tenants', v_new.id::text,
     jsonb_build_object(
       'status', v_prev.status,
       'status_reason', v_prev.status_reason,
       'status_changed_at', v_prev.status_changed_at
     ),
     jsonb_build_object(
       'status', v_new.status,
       'status_reason', v_new.status_reason,
       'status_changed_at', v_new.status_changed_at
     ),
     jsonb_build_object('slug', v_prev.slug, 'reason', v_reason));

  RETURN jsonb_build_object(
    'id', v_new.id,
    'slug', v_new.slug,
    'status', v_new.status,
    'status_changed_at', v_new.status_changed_at,
    'status_reason', v_new.status_reason,
    'updated_at', v_new.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_tenant_lifecycle_status(UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tenant_lifecycle_status(UUID, TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) TO authenticated, service_role;
