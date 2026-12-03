-- 20261202000700_push_token_handover.sql
--
-- A device's Expo push token belongs to the install, not to the account that
-- first registered it. push_tokens_own (20260812160000) correctly stops one
-- user writing another user's token, but it also blocks the next account on
-- the same phone: the token is identical, the upsert's conflict target is the
-- existing row, and its UPDATE policy denies the write. The previous account
-- then keeps receiving its own case notifications on a device someone else is
-- using.
--
-- register_push_token() is the single write path that may move a device token
-- to the authenticated caller. It re-checks an ACTIVE profile in the JWT's
-- tenant before touching the row, so a suspended or foreign account cannot
-- claim a device. No tenant or user id is taken from the client.
--
-- destructive: no — one SECURITY DEFINER function; existing rows and policies
-- are unchanged.

CREATE OR REPLACE FUNCTION public.register_push_token(p_token TEXT, p_platform TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_tenant UUID;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'register_push_token: not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_token IS NULL OR char_length(p_token) < 10 OR char_length(p_token) > 512 THEN
    RAISE EXCEPTION 'register_push_token: invalid token' USING ERRCODE = '22023';
  END IF;

  IF p_platform IS NULL OR p_platform NOT IN ('ios', 'android') THEN
    RAISE EXCEPTION 'register_push_token: invalid platform' USING ERRCODE = '22023';
  END IF;

  SELECT p.tenant_id
    INTO v_tenant
    FROM public.profiles p
   WHERE p.user_id = v_user
     AND p.tenant_id = get_tenant_id()
     AND COALESCE(p.status, 'active') = 'active'
   LIMIT 1;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'register_push_token: no active membership in this tenant'
      USING ERRCODE = '42501';
  END IF;

  -- The row follows the device. Removing the previous owner's claim is what
  -- stops the old account's notifications reaching the new user.
  DELETE FROM public.push_tokens WHERE token = p_token;

  INSERT INTO public.push_tokens (tenant_id, user_id, token, platform, active, last_seen_at)
  VALUES (v_tenant, v_user, p_token, p_platform, true, now());
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_token(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_push_token(TEXT, TEXT) TO authenticated;
