-- S1-L34: atomic, tenant-audited web module toggles.
--
-- `PUT /api/[tenant]/admin/modules` previously read and upserted
-- `tenant_settings.features` through the service-role client and inserted the
-- `tenant_modules_update` `audit_logs` row best-effort (the error was logged
-- and ignored), so a failed audit write still changed the institution's
-- module toggles and the change could go unaudited.
--
-- `set_tenant_modules` verifies the caller is an active
-- director/institution_admin/admin of an active tenant from auth.uid(),
-- validates the allowlisted boolean changes, locks the tenant and settings
-- rows, merges the changes into `features.web_modules` while preserving
-- unrelated feature keys, updates `tenant_settings`, and writes the
-- before/after `audit_logs` row in the same transaction (audit failure rolls
-- the toggle change back / fail closed). An update that changes no effective
-- toggle is a no-op without write or audit row.
--
-- destructive: no — one new function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.set_tenant_modules(
  p_changes JSONB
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
  v_settings public.tenant_settings%ROWTYPE;
  v_features JSONB;
  v_web_modules JSONB;
  v_before JSONB := '{}'::jsonb;
  v_after JSONB := '{}'::jsonb;
  v_key TEXT;
  v_keys TEXT[] := ARRAY['reflections', 'milestones', 'benchmarks', 'compliance', 'duty_hours'];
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

  IF p_changes IS NULL
     OR jsonb_typeof(p_changes) IS DISTINCT FROM 'object'
     OR p_changes = '{}'::jsonb THEN
    RAISE EXCEPTION 'modules update must be a non-empty object'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_each(p_changes) AS e(key, value)
    WHERE NOT (e.key = ANY(v_keys))
       OR jsonb_typeof(e.value) IS DISTINCT FROM 'boolean'
  ) THEN
    RAISE EXCEPTION 'invalid module update'
      USING ERRCODE = '22023';
  END IF;

  -- Serialise settings changes in the tenant.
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

  SELECT * INTO v_settings
  FROM public.tenant_settings
  WHERE tenant_id = v_profile.tenant_id
  FOR UPDATE;

  IF v_settings.features IS NOT NULL
     AND jsonb_typeof(v_settings.features) = 'object' THEN
    v_features := v_settings.features;
  ELSE
    v_features := '{}'::jsonb;
  END IF;

  IF jsonb_typeof(v_features -> 'web_modules') = 'object' THEN
    v_web_modules := v_features -> 'web_modules';
  ELSE
    v_web_modules := '{}'::jsonb;
  END IF;

  -- Effective module map: all enabled unless stored value is explicit false.
  FOREACH v_key IN ARRAY v_keys LOOP
    v_before := v_before || jsonb_build_object(
      v_key,
      NOT COALESCE(v_web_modules -> v_key = 'false'::jsonb, FALSE)
    );
  END LOOP;

  v_web_modules := v_web_modules || p_changes;

  FOREACH v_key IN ARRAY v_keys LOOP
    v_after := v_after || jsonb_build_object(
      v_key,
      NOT COALESCE(v_web_modules -> v_key = 'false'::jsonb, FALSE)
    );
  END LOOP;

  IF v_after = v_before THEN
    RETURN jsonb_build_object(
      'modules', v_after,
      'unchanged', true
    );
  END IF;

  v_features := jsonb_set(v_features, '{web_modules}', v_web_modules, TRUE);

  INSERT INTO public.tenant_settings (tenant_id, features, updated_at)
  VALUES (v_profile.tenant_id, v_features, now())
  ON CONFLICT (tenant_id)
  DO UPDATE SET features = EXCLUDED.features,
                updated_at = now();

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_profile.tenant_id, v_actor, 'tenant_modules_update', 'tenant_settings', v_profile.tenant_id,
     jsonb_build_object(
       'before', jsonb_build_object('web_modules', v_before),
       'after', jsonb_build_object('web_modules', v_after)
     ));

  RETURN jsonb_build_object(
    'modules', v_after,
    'unchanged', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_tenant_modules(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tenant_modules(JSONB) TO authenticated, service_role;
