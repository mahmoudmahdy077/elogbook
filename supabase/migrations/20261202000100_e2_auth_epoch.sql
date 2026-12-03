-- 20261202000100_e2_auth_epoch.sql
--
-- E2 loop 3: session revocation by epoch.
--
-- GoTrue's admin API can only sign out a session when its JWT is available;
-- there is no documented revoke-by-user-id, and access tokens stay valid until
-- `exp`. A per-user epoch closes that gap at our server:
--
--   profiles.auth_epoch          current value, read by getAuthContext and the
--                                mobile bearer path
--   auth.users.raw_app_meta_data JWT app_metadata.auth_epoch, mirrored so a
--                                token carries the value it was minted with
--
-- The AFTER UPDATE trigger bumps both on role, tenant or status changes. A
-- token whose claim differs from the profile is rejected. Missing claim = 0,
-- so tokens issued before this migration keep working until a real bump.
--
-- destructive: no — one column, one function, one trigger.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS auth_epoch integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.bump_auth_epoch(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_epoch integer;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 0;
  END IF;

  UPDATE auth.users
     SET raw_app_meta_data =
           COALESCE(raw_app_meta_data, '{}'::jsonb)
           || jsonb_build_object(
                'auth_epoch',
                COALESCE((raw_app_meta_data->>'auth_epoch')::integer, 0) + 1
              )
   WHERE id = p_user_id;

  UPDATE public.profiles
     SET auth_epoch = COALESCE(auth_epoch, 0) + 1
   WHERE user_id = p_user_id
  RETURNING auth_epoch INTO v_epoch;

  RETURN COALESCE(v_epoch, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.bump_auth_epoch(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_auth_epoch(uuid) TO service_role;

COMMENT ON FUNCTION public.bump_auth_epoch(uuid) IS
  'E2: bump profiles.auth_epoch and mirror it into JWT app_metadata so a token minted before a role/tenant/status change is rejected.';

CREATE OR REPLACE FUNCTION public.on_profile_identity_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.bump_auth_epoch(NEW.user_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profile_identity_change ON public.profiles;
CREATE TRIGGER trg_profile_identity_change
  AFTER UPDATE OF role, tenant_id, status ON public.profiles
  FOR EACH ROW
  WHEN (
    OLD.role IS DISTINCT FROM NEW.role
    OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
    OR OLD.status IS DISTINCT FROM NEW.status
  )
  EXECUTE FUNCTION public.on_profile_identity_change();

COMMENT ON TRIGGER trg_profile_identity_change ON public.profiles IS
  'E2: bump auth_epoch when role, tenant or status changes. The function updates only auth_epoch, so this column-list trigger does not recurse.';
