-- 20261202000400_e2_recovery_aal2.sql
--
-- SKILLS25 loop 1 / E2: recovery codes must only be minted at AAL2.
--
-- issue_mfa_recovery_codes() only checked auth.uid(), so a stolen password
-- session (AAL1) could mint ten codes and then use one through the AAL1
-- recovery route to remove every TOTP factor. That downgrades MFA with no
-- second factor. Issuance now requires the JWT `aal` claim to be aal2 and a
-- verified factor to exist. Consumption stays available at AAL1 because that
-- is the lost-factor path; it is single-use and bumps the auth epoch.
--
-- destructive: no — one function replaced.

CREATE OR REPLACE FUNCTION public.issue_mfa_recovery_codes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_aal text;
  v_pepper text;
  v_codes text[] := ARRAY[]::text[];
  v_code text;
  i integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  v_aal := COALESCE(
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb) ->> 'aal',
    ''
  );
  IF v_aal <> 'aal2' THEN
    RAISE EXCEPTION 'AAL2 is required to issue recovery codes' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.mfa_factors
     WHERE user_id = v_uid AND status = 'verified'
  ) THEN
    RAISE EXCEPTION 'a verified factor is required to issue recovery codes' USING ERRCODE = '42501';
  END IF;

  SELECT pepper INTO v_pepper FROM public.mfa_recovery_pepper WHERE id;
  IF v_pepper IS NULL OR v_pepper = '' THEN
    RAISE EXCEPTION 'recovery pepper is not configured' USING ERRCODE = 'P0001';
  END IF;

  -- A new set replaces any unused set; used rows stay for the audit trail.
  DELETE FROM public.mfa_recovery_codes
   WHERE user_id = v_uid AND used_at IS NULL;

  FOR i IN 1..10 LOOP
    v_code := encode(extensions.gen_random_bytes(10), 'hex');
    INSERT INTO public.mfa_recovery_codes (user_id, code_hash)
    VALUES (v_uid, encode(extensions.hmac(v_code, v_pepper, 'sha256'), 'hex'));
    v_codes := array_append(v_codes, v_code);
  END LOOP;

  RETURN to_jsonb(v_codes);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_mfa_recovery_codes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_mfa_recovery_codes() TO authenticated;

COMMENT ON FUNCTION public.issue_mfa_recovery_codes() IS
  'E2/SKILLS25: mint ten one-time recovery codes. Requires AAL2 and a verified factor; consumption stays available at AAL1.';
