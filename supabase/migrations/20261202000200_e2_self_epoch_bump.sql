-- 20261202000200_e2_self_epoch_bump.sql
--
-- E2 loop 4: password changes must revoke tokens minted before the change.
-- The admin path (reset-password mail, deactivation) uses the service-role
-- bump_auth_epoch(uuid). The self-service reset page cannot pass a user id:
-- this wrapper takes none and bumps auth.uid() only, so a signed-in user
-- cannot bump (or infer) another account.
--
-- destructive: no — one function.

CREATE OR REPLACE FUNCTION public.bump_own_auth_epoch()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  RETURN public.bump_auth_epoch(v_uid);
END;
$$;

REVOKE ALL ON FUNCTION public.bump_own_auth_epoch() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_own_auth_epoch() TO authenticated;

COMMENT ON FUNCTION public.bump_own_auth_epoch() IS
  'E2: self-service epoch bump for password changes. Takes no target; bumps auth.uid() only.';
