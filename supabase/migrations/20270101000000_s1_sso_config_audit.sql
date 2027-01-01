-- S1-L36: atomic, tenant-audited SSO configuration create, update and delete.
--
-- `POST`/`PUT /api/[tenant]/admin/sso` stored the config through
-- `store_sso_config` and then inserted `sso_config_create` / `sso_config_update`
-- `audit_logs` rows best-effort (errors ignored). `DELETE` removed the row via
-- the service-role client and inserted `sso_config_delete` best-effort as
-- well. A failed audit write still created, changed or deleted an SSO config
-- without an audit row.
--
-- `store_sso_config` now re-checks active institution_admin/admin authority of
-- an active tenant from auth.uid(), locks the tenant row (serialises SSO
-- changes per tenant), validates protocol/default_role/URL requirements,
-- preserves the existing secret-encryption contract, and writes the
-- before/after `audit_logs` row (`sso_config_create` or `sso_config_update`)
-- in the same transaction (audit failure rolls the config write back / fail
-- closed).
--
-- `delete_sso_config` applies the same live authority/tenant lock, locks the
-- tenant-scoped config row, deletes it and writes the before/after
-- `sso_config_delete` audit row atomically (audit failure rolls the delete
-- back / fail closed).
--
-- destructive: no — replaces one function and adds one function; no rows or
-- tables removed.

CREATE OR REPLACE FUNCTION public.store_sso_config(
  p_protocol TEXT,
  p_metadata_url TEXT,
  p_discovery_url TEXT,
  p_idp_entity_id TEXT,
  p_idp_certificate TEXT,
  p_client_id TEXT,
  p_client_secret TEXT,
  p_default_role TEXT,
  p_is_active BOOLEAN,
  p_config_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_row public.tenant_sso_configs%ROWTYPE;
  v_stored public.tenant_sso_configs%ROWTYPE;
  v_key TEXT;
  v_tenant_id UUID;
  v_id UUID;
  v_protocol TEXT := lower(btrim(COALESCE(p_protocol, '')));
  v_default_role TEXT := COALESCE(NULLIF(btrim(COALESCE(p_default_role, '')), ''), 'resident');
  v_is_active BOOLEAN := COALESCE(p_is_active, true);
  v_action TEXT;
  v_before JSONB := '{}'::jsonb;
  v_after JSONB := '{}'::jsonb;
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
     OR v_profile.role NOT IN ('institution_admin', 'admin') THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  v_tenant_id := v_profile.tenant_id;

  -- Serialise SSO configuration changes in the tenant.
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND OR v_tenant.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  IF v_protocol NOT IN ('saml', 'oidc') THEN
    RETURN jsonb_build_object('error', 'Protocol must be one of: saml, oidc');
  END IF;

  IF v_default_role NOT IN ('resident', 'supervisor', 'director', 'institution_admin') THEN
    RETURN jsonb_build_object('error', 'Role must be one of: resident, supervisor, director, institution_admin');
  END IF;

  IF v_protocol = 'saml' AND NULLIF(btrim(COALESCE(p_metadata_url, '')), '') IS NULL THEN
    RETURN jsonb_build_object('error', 'SAML requires a metadata URL');
  END IF;

  IF v_protocol = 'oidc' AND NULLIF(btrim(COALESCE(p_discovery_url, '')), '') IS NULL THEN
    RETURN jsonb_build_object('error', 'OIDC requires a discovery URL');
  END IF;

  v_key := current_setting('app.encryption_key', true);

  IF p_config_id IS NULL THEN
    v_action := 'sso_config_create';

    IF v_key IS NOT NULL AND v_key <> '' AND p_client_secret IS NOT NULL THEN
      INSERT INTO public.tenant_sso_configs
        (tenant_id, protocol, metadata_url, discovery_url, idp_entity_id,
         idp_certificate, client_id, client_secret_encrypted, default_role, is_active)
      VALUES
        (v_tenant_id, v_protocol, p_metadata_url, p_discovery_url, p_idp_entity_id,
         p_idp_certificate, p_client_id,
         extensions.pgp_sym_encrypt(p_client_secret, v_key)::text,
         v_default_role, v_is_active)
      RETURNING * INTO v_stored;
    ELSE
      INSERT INTO public.tenant_sso_configs
        (tenant_id, protocol, metadata_url, discovery_url, idp_entity_id,
         idp_certificate, client_id, client_secret_encrypted, default_role, is_active)
      VALUES
        (v_tenant_id, v_protocol, p_metadata_url, p_discovery_url, p_idp_entity_id,
         p_idp_certificate, p_client_id, p_client_secret, v_default_role, v_is_active)
      RETURNING * INTO v_stored;
    END IF;
  ELSE
    v_action := 'sso_config_update';

    SELECT * INTO v_row
    FROM public.tenant_sso_configs
    WHERE id = p_config_id
      AND tenant_id = v_tenant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('error', 'SSO config not found or access denied');
    END IF;

    v_before := jsonb_build_object(
      'protocol', v_row.protocol,
      'metadata_url', v_row.metadata_url,
      'discovery_url', v_row.discovery_url,
      'idp_entity_id', v_row.idp_entity_id,
      'client_id', v_row.client_id,
      'default_role', v_row.default_role,
      'is_active', v_row.is_active
    );

    UPDATE public.tenant_sso_configs
       SET protocol = v_protocol,
           metadata_url = p_metadata_url,
           discovery_url = p_discovery_url,
           idp_entity_id = p_idp_entity_id,
           idp_certificate = p_idp_certificate,
           client_id = p_client_id,
           client_secret_encrypted = CASE
             WHEN p_client_secret IS NOT NULL AND v_key IS NOT NULL AND v_key <> ''
               THEN extensions.pgp_sym_encrypt(p_client_secret, v_key)::text
             WHEN p_client_secret IS NOT NULL
               THEN p_client_secret
             ELSE client_secret_encrypted
           END,
           default_role = v_default_role,
           is_active = v_is_active,
           updated_at = now()
     WHERE id = v_row.id
       AND tenant_id = v_tenant_id
    RETURNING * INTO v_stored;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('error', 'SSO config not found or access denied');
    END IF;
  END IF;

  v_id := v_stored.id;
  v_after := jsonb_build_object(
    'protocol', v_stored.protocol,
    'metadata_url', v_stored.metadata_url,
    'discovery_url', v_stored.discovery_url,
    'idp_entity_id', v_stored.idp_entity_id,
    'client_id', v_stored.client_id,
    'default_role', v_stored.default_role,
    'is_active', v_stored.is_active
  );

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_tenant_id, v_actor, v_action, 'tenant_sso_configs', v_id,
     jsonb_build_object('before', v_before, 'after', v_after));

  RETURN jsonb_build_object('id', v_id, 'tenant_id', v_tenant_id, 'success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_sso_config(
  p_config_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_row public.tenant_sso_configs%ROWTYPE;
  v_tenant_id UUID;
  v_before JSONB;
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
     OR v_profile.role NOT IN ('institution_admin', 'admin') THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  IF p_config_id IS NULL THEN
    RETURN jsonb_build_object('error', 'Config ID is required');
  END IF;

  v_tenant_id := v_profile.tenant_id;

  -- Serialise SSO configuration changes in the tenant.
  SELECT * INTO v_tenant
  FROM public.tenants
  WHERE id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND OR v_tenant.status IS DISTINCT FROM 'active' THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_row
  FROM public.tenant_sso_configs
  WHERE id = p_config_id
    AND tenant_id = v_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'SSO config not found');
  END IF;

  v_before := jsonb_build_object(
    'protocol', v_row.protocol,
    'metadata_url', v_row.metadata_url,
    'discovery_url', v_row.discovery_url,
    'idp_entity_id', v_row.idp_entity_id,
    'client_id', v_row.client_id,
    'default_role', v_row.default_role,
    'is_active', v_row.is_active
  );

  DELETE FROM public.tenant_sso_configs
  WHERE id = v_row.id
    AND tenant_id = v_tenant_id;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_tenant_id, v_actor, 'sso_config_delete', 'tenant_sso_configs', v_row.id,
     jsonb_build_object('before', v_before, 'after', '{}'::jsonb));

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.store_sso_config(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.store_sso_config(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.delete_sso_config(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_sso_config(UUID) TO authenticated, service_role;
