-- S1-L37: atomic, tenant-audited branding publication (update and revert).
--
-- `POST /api/[tenant]/admin/branding` wrote three separate things through the
-- service-role client: updated `tenants.custom_branding`, advanced and
-- inserted a `tenant_theme_revisions` row (max(version)+1 computed outside any
-- lock, insert error only surfaced as a warning) and then inserted the
-- `branding_update` / `branding_revert` `audit_logs` row without checking the
-- error. A failed audit insert still published the branding, and two
-- concurrent publishes could race on UNIQUE (tenant_id, version).
--
-- `publish_tenant_branding(p_config, p_revert)` now:
--   - re-checks live active director/institution_admin/admin authority of an
--     active tenant from auth.uid();
--   - locks the tenant row (serialises branding publishes per tenant);
--   - re-checks the plan entitlement in the database (active subscription
--     whose plan sets features.custom_branding = true), matching
--     hasBrandingEntitlement(), so the route plan gate cannot be bypassed by
--     calling the RPC directly;
--   - validates the published config against the same allowlisted keys and
--     value shapes as the route / theme policy;
--   - updates `tenants.custom_branding`, computes the next revision version
--     under the tenant lock, inserts the `published` revision, and writes one
--     before/after `audit_logs` row (`branding_update` or `branding_revert`)
--     in the same transaction (audit failure rolls everything back / fail
--     closed);
--   - returns the published config, revision id and version.
--
-- destructive: no — adds one function; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.publish_tenant_branding(
  p_config JSONB,
  p_revert BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_entitled BOOLEAN;
  v_key TEXT;
  v_value TEXT;
  v_before JSONB;
  v_action TEXT;
  v_version INT;
  v_revision_id UUID;
BEGIN
  IF v_actor IS NULL THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE user_id = v_actor
  LIMIT 1;

  IF NOT FOUND
     OR v_profile.status IS DISTINCT FROM 'active'
     OR v_profile.role NOT IN ('director', 'institution_admin', 'admin') THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  -- Serialise branding publishes in the tenant.
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_profile.tenant_id
  FOR UPDATE;

  IF NOT FOUND OR v_tenant.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  -- Plan gate mirrors hasBrandingEntitlement(): an active subscription whose
  -- plan sets features.custom_branding = true.
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions s
    JOIN public.subscription_plans sp ON sp.id = s.plan_id
    WHERE s.tenant_id = v_tenant.id
      AND s.status = 'active'
      AND sp.features -> 'custom_branding' = 'true'::jsonb
  ) INTO v_entitled;

  IF NOT v_entitled THEN
    RETURN jsonb_build_object('error', 'Custom branding is not available on your plan');
  END IF;

  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    RETURN jsonb_build_object('error', 'Invalid branding config');
  END IF;

  FOR v_key IN SELECT jsonb_object_keys(p_config) LOOP
    IF v_key NOT IN ('logo_url', 'primary_color', 'footer_text', 'institution_name', 'density') THEN
      RETURN jsonb_build_object('error', format('disallowed theme key: %s', v_key));
    END IF;
    IF jsonb_typeof(p_config -> v_key) <> 'string' THEN
      RETURN jsonb_build_object('error', format('%s must be a non-empty string', v_key));
    END IF;
    v_value := btrim(p_config ->> v_key);
    IF v_value = '' THEN
      RETURN jsonb_build_object('error', format('%s must be a non-empty string', v_key));
    END IF;
    IF v_key = 'primary_color' AND v_value !~ '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' THEN
      RETURN jsonb_build_object('error', 'primary_color must be a hex color like #007AFF');
    END IF;
    IF v_key = 'logo_url' AND (char_length(v_value) > 500 OR v_value !~* '^https?://') THEN
      RETURN jsonb_build_object('error', 'logo_url must be a valid http(s) URL (max 500 chars)');
    END IF;
    IF v_key = 'footer_text' AND char_length(v_value) > 160 THEN
      RETURN jsonb_build_object('error', 'footer_text too long (max 160)');
    END IF;
    IF v_key = 'institution_name' AND char_length(v_value) > 80 THEN
      RETURN jsonb_build_object('error', 'institution_name too long (max 80)');
    END IF;
    IF v_key = 'density' AND v_value NOT IN ('compact', 'comfortable') THEN
      RETURN jsonb_build_object('error', 'density must be compact or comfortable');
    END IF;
  END LOOP;

  v_before := COALESCE(v_tenant.custom_branding, '{}'::jsonb);
  v_action := CASE WHEN COALESCE(p_revert, FALSE) THEN 'branding_revert' ELSE 'branding_update' END;

  UPDATE public.tenants
     SET custom_branding = p_config
   WHERE id = v_tenant.id;

  -- Computed under the tenant row lock: concurrent publishes serialise instead
  -- of colliding on UNIQUE (tenant_id, version).
  SELECT COALESCE(MAX(version), 0) + 1
    INTO v_version
  FROM public.tenant_theme_revisions
  WHERE tenant_id = v_tenant.id;

  INSERT INTO public.tenant_theme_revisions
    (tenant_id, version, config, status, created_by)
  VALUES
    (v_tenant.id, v_version, p_config, 'published', v_actor)
  RETURNING id INTO v_revision_id;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_tenant.id, v_actor, v_action, 'tenant', v_tenant.id,
     jsonb_build_object('before', v_before, 'after', p_config));

  RETURN jsonb_build_object(
    'success', TRUE,
    'branding', p_config,
    'version', v_version,
    'revision_id', v_revision_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_tenant_branding(JSONB, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_tenant_branding(JSONB, BOOLEAN) TO authenticated, service_role;
