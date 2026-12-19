-- ============================================================================
-- 20261221000000_s5_operator_email_lookup.sql (S5-L16)
--
-- Platform operators granted access by pasting a raw auth UUID
-- (`grant_platform_admin(user_id, reason)`), which required shell/SQL access to
-- look up. This read-only RPC lets an active platform operator find a user by
-- exact email address and returns only the display fields the operator console
-- needs (user id, email, name, role, status, tenant, whether a profile exists).
--
-- The function is SECURITY DEFINER because auth.users is not exposed through
-- the API, checks active platform-admin authority from auth.uid(), validates
-- and normalises the email, and never writes. Direct auth.users access stays
-- closed. Read-only lookup is not audited; the grant itself remains audited in
-- platform_audit_logs.
--
-- destructive: no — one read-only function; no table or row changes.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.lookup_platform_user_by_email(p_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_user RECORD;
BEGIN
  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = v_actor AND pa.status = 'active'
  ) THEN
    RAISE EXCEPTION 'active platform administrator required'
      USING ERRCODE = '42501';
  END IF;

  IF v_email = ''
     OR char_length(v_email) > 320
     OR position('@' IN v_email) < 2
     OR position('.' IN split_part(v_email, '@', 2)) = 0
  THEN
    RAISE EXCEPTION 'a valid email is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT u.id AS user_id,
         u.email AS email,
         p.user_id IS NOT NULL AS has_profile,
         p.full_name AS full_name,
         p.role AS role,
         p.status AS status,
         t.name AS tenant_name,
         t.slug AS tenant_slug
    INTO v_user
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.user_id = u.id
  LEFT JOIN public.tenants t ON t.id = p.tenant_id
  WHERE lower(u.email) = v_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'user_id', v_user.user_id,
    'email', v_user.email,
    'has_profile', COALESCE(v_user.has_profile, false),
    'full_name', v_user.full_name,
    'role', v_user.role,
    'status', v_user.status,
    'tenant_name', v_user.tenant_name,
    'tenant_slug', v_user.tenant_slug
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_platform_user_by_email(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lookup_platform_user_by_email(TEXT) TO authenticated, service_role;
