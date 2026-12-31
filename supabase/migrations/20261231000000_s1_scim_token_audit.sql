-- S1-L35: atomic, tenant-audited SCIM token creation and revocation.
--
-- `POST /api/[tenant]/admin/scim` inserted a `scim_tokens` row through the
-- service-role client and then inserted the `scim_token_create` `audit_logs`
-- row best-effort (error ignored); `DELETE` updated `revoked_at` via service
-- role and inserted `scim_token_revoke` best-effort as well. A failed audit
-- write still minted or revoked a SCIM token, leaving the change unaudited.
--
-- `create_scim_token` verifies the caller is an active
-- institution_admin/admin of an active tenant from auth.uid(), validates the
-- token hash and optional description, locks the tenant row (serialises
-- token changes per tenant), inserts the token, and writes the
-- `scim_token_create` audit row in the same transaction (audit failure rolls
-- the token insert back / fail closed).
--
-- `revoke_scim_token` re-checks the same live authority, locks the tenant and
-- token rows, returns unchanged without write/audit when the token is already
-- revoked, and otherwise sets `revoked_at` plus the before/after
-- `scim_token_revoke` audit row atomically (audit failure rolls the revoke
-- back / fail closed).
--
-- destructive: no — two new functions; no rows or tables removed.

CREATE OR REPLACE FUNCTION public.create_scim_token(
  p_token_hash TEXT,
  p_description TEXT DEFAULT NULL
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
  v_token public.scim_tokens%ROWTYPE;
  v_description TEXT;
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
     OR v_profile.role NOT IN ('institution_admin', 'admin') THEN
    RAISE EXCEPTION 'active institution admin required'
      USING ERRCODE = '42501';
  END IF;

  -- Serialise SCIM token changes in the tenant.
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

  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid token hash'
      USING ERRCODE = '22023';
  END IF;

  IF p_description IS NOT NULL THEN
    v_description := btrim(p_description);
    IF v_description = '' THEN
      v_description := NULL;
    END IF;
    IF v_description IS NOT NULL AND char_length(v_description) > 200 THEN
      RAISE EXCEPTION 'description too long'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.scim_tokens
    (tenant_id, token_hash, description, created_by)
  VALUES
    (v_profile.tenant_id, p_token_hash, v_description, v_actor)
  RETURNING * INTO v_token;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_profile.tenant_id, v_actor, 'scim_token_create', 'scim_tokens', v_token.id,
     jsonb_build_object(
       'before', '{}'::jsonb,
       'after', jsonb_build_object('description', v_description)
     ));

  RETURN jsonb_build_object(
    'token', jsonb_build_object(
      'id', v_token.id,
      'tenant_id', v_token.tenant_id,
      'description', v_token.description,
      'created_by', v_token.created_by,
      'created_at', v_token.created_at,
      'last_used_at', v_token.last_used_at,
      'revoked_at', v_token.revoked_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_scim_token(
  p_token_id UUID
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
  v_token public.scim_tokens%ROWTYPE;
  v_revoked_at TIMESTAMPTZ := now();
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
     OR v_profile.role NOT IN ('institution_admin', 'admin') THEN
    RAISE EXCEPTION 'active institution admin required'
      USING ERRCODE = '42501';
  END IF;

  IF p_token_id IS NULL THEN
    RAISE EXCEPTION 'Token id is required'
      USING ERRCODE = '22023';
  END IF;

  -- Serialise SCIM token changes in the tenant.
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

  SELECT * INTO v_token
  FROM public.scim_tokens
  WHERE id = p_token_id
    AND tenant_id = v_profile.tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Token not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_token.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'unchanged', true,
      'revoked_at', v_token.revoked_at
    );
  END IF;

  UPDATE public.scim_tokens
  SET revoked_at = v_revoked_at
  WHERE id = v_token.id;

  INSERT INTO public.audit_logs
    (tenant_id, user_id, action, resource_type, resource_id, changes)
  VALUES
    (v_profile.tenant_id, v_actor, 'scim_token_revoke', 'scim_tokens', v_token.id,
     jsonb_build_object(
       'before', jsonb_build_object('revoked_at', v_token.revoked_at),
       'after', jsonb_build_object('revoked_at', v_revoked_at)
     ));

  RETURN jsonb_build_object(
    'success', true,
    'unchanged', false,
    'revoked_at', v_revoked_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_scim_token(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_scim_token(TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.revoke_scim_token(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_scim_token(UUID) TO authenticated, service_role;
