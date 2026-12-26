-- S5-L28: atomic platform-audited tenant creation.
--
-- `POST /api/platform/tenants` previously inserted a tenant through the
-- service-role client and then inserted a tenant `audit_logs` row best-effort
-- (the insert error was ignored), so a failed audit write still created the
-- tenant and the creation never appeared in `platform_audit_logs` / the
-- /platform audit trail.
--
-- `create_platform_tenant` verifies the caller is an active platform
-- administrator (from auth.uid()), validates and normalises name/slug/type,
-- inserts the tenant and writes the tenant `audit_logs` create_tenant row and
-- one `platform_audit_logs` tenant_created row in the same transaction
-- (audit failure rolls creation back / fail closed).
--
-- destructive: no — one new function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.create_platform_tenant(
  p_name TEXT,
  p_slug TEXT,
  p_tenant_type TEXT DEFAULT 'institution'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_name TEXT := btrim(COALESCE(p_name, ''));
  v_slug TEXT := lower(btrim(COALESCE(p_slug, '')));
  v_type TEXT := COALESCE(NULLIF(btrim(COALESCE(p_tenant_type, '')), ''), 'institution');
  v_tenant public.tenants%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'name must be between 2 and 120 characters'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(v_slug) < 2 OR char_length(v_slug) > 60
     OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'slug must be lowercase letters, numbers and single hyphens'
      USING ERRCODE = '22023';
  END IF;

  IF v_slug IN (
    'platform', 'api', 'auth', 'setup', 'update', 'admin', 'login', 'signup',
    'pricing', 'contact', 'dashboard', 'mfa', 'onboarding', 'global-community'
  ) THEN
    RAISE EXCEPTION 'reserved tenant slug'
      USING ERRCODE = '22023';
  END IF;

  IF v_type NOT IN ('institution', 'individual') THEN
    RAISE EXCEPTION 'tenant_type must be institution or individual'
      USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO public.tenants
      (name, slug, tenant_type, mrn_hash_salt, settings, status)
    VALUES
      (v_name, v_slug, v_type,
       encode(extensions.gen_random_bytes(32), 'hex'), '{}'::jsonb, 'active')
    RETURNING * INTO v_tenant;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'slug_taken'
      USING ERRCODE = '23505';
  END;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_tenant.id, v_actor, 'create_tenant', 'tenants', v_tenant.id,
     jsonb_build_object(
       'name', v_tenant.name,
       'slug', v_tenant.slug,
       'tenant_type', v_tenant.tenant_type
     ));

  INSERT INTO public.platform_audit_logs
    (actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata)
  VALUES
    (v_actor, 'tenant_created', 'tenants', v_tenant.id::text, NULL,
     jsonb_build_object(
       'name', v_tenant.name,
       'slug', v_tenant.slug,
       'tenant_type', v_tenant.tenant_type,
       'status', v_tenant.status
     ),
     jsonb_build_object('slug', v_tenant.slug));

  RETURN jsonb_build_object(
    'id', v_tenant.id,
    'name', v_tenant.name,
    'slug', v_tenant.slug,
    'tenant_type', v_tenant.tenant_type
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_platform_tenant(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_platform_tenant(TEXT, TEXT, TEXT) TO authenticated, service_role;
