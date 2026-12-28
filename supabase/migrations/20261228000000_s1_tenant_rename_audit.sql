-- S1-L32: atomic, tenant-audited institution rename.
--
-- `PUT /api/[tenant]/admin/settings` previously updated `tenants` through the
-- service-role client and then inserted the `tenant_settings_update`
-- `audit_logs` row best-effort (the insert error was logged and ignored), so a
-- failed audit write still renamed the institution and the change could go
-- unaudited.
--
-- `rename_tenant_institution` verifies the caller is an active
-- director/institution_admin/admin of an active tenant from auth.uid(), locks
-- the tenant row, enforces optional optimistic concurrency, normalises and
-- validates the name, updates the tenant, and writes the before/after
-- `audit_logs` row in the same transaction (audit failure rolls the rename
-- back / fail closed).
--
-- destructive: no — one new function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.rename_tenant_institution(
  p_name TEXT,
  p_expected_name TEXT DEFAULT NULL,
  p_expectation_set BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_name TEXT;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'active institution admin required'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE user_id = v_actor
  LIMIT 1;

  IF NOT FOUND
     OR v_profile.status IS DISTINCT FROM 'active'
     OR v_profile.role NOT IN ('director', 'institution_admin', 'admin') THEN
    RAISE EXCEPTION 'active institution admin required'
      USING ERRCODE = '42501';
  END IF;

  IF p_name IS NULL OR p_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid institution name'
      USING ERRCODE = '22023';
  END IF;

  v_name := btrim(regexp_replace(p_name, ' {2,}', ' ', 'g'));
  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'name must be between 2 and 120 characters'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_profile.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_tenant.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'tenant is not active'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(p_expectation_set, FALSE)
     AND (p_expected_name IS NULL OR v_tenant.name IS DISTINCT FROM p_expected_name) THEN
    RAISE EXCEPTION 'tenant_conflict'
      USING ERRCODE = 'P0003';
  END IF;

  IF v_tenant.name = v_name THEN
    RETURN jsonb_build_object(
      'name', v_tenant.name,
      'slug', v_tenant.slug,
      'unchanged', true
    );
  END IF;

  UPDATE public.tenants
  SET name = v_name,
      updated_at = now()
  WHERE id = v_tenant.id;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_tenant.id, v_actor, 'tenant_settings_update', 'tenant', v_tenant.id,
     jsonb_build_object(
       'before', jsonb_build_object('name', v_tenant.name),
       'after', jsonb_build_object('name', v_name)
     ));

  RETURN jsonb_build_object(
    'name', v_name,
    'slug', v_tenant.slug,
    'unchanged', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rename_tenant_institution(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_tenant_institution(TEXT, TEXT, BOOLEAN) TO authenticated, service_role;
