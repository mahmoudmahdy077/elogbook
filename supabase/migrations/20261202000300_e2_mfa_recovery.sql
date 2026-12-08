-- 20261202000300_e2_mfa_recovery.sql
--
-- E2 loop 5: one-time MFA recovery codes.
--
-- Codes are 20 hex chars (80 bits) generated in the database, stored as
-- HMAC-SHA256(code, pepper), and returned in plaintext exactly once. The
-- pepper lives in a one-row table with RLS enabled and no policies; only the
-- SECURITY DEFINER functions read it. Consuming a code marks it used, bumps
-- the caller's auth_epoch (so every existing token is rejected) and returns
-- true. The application then removes the TOTP factor through GoTrue and
-- forces re-enrollment; a code never bypasses MFA.
--
-- destructive: no — two tables, three functions.

CREATE TABLE IF NOT EXISTS public.mfa_recovery_pepper (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  pepper text NOT NULL
);
ALTER TABLE public.mfa_recovery_pepper ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfa_recovery_pepper FROM PUBLIC, anon, authenticated;

INSERT INTO public.mfa_recovery_pepper (id, pepper)
VALUES (true, encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mfa_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mfa_recovery_codes FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_codes_user_unused
  ON public.mfa_recovery_codes(user_id)
  WHERE used_at IS NULL;

CREATE OR REPLACE FUNCTION public.issue_mfa_recovery_codes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pepper text;
  v_codes text[] := ARRAY[]::text[];
  v_code text;
  i integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION public.consume_mfa_recovery_code(p_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_pepper text;
  v_hash text;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_code IS NULL OR length(p_code) < 8 THEN
    RETURN false;
  END IF;

  SELECT pepper INTO v_pepper FROM public.mfa_recovery_pepper WHERE id;
  IF v_pepper IS NULL OR v_pepper = '' THEN
    RETURN false;
  END IF;

  v_hash := encode(extensions.hmac(p_code, v_pepper, 'sha256'), 'hex');

  UPDATE public.mfa_recovery_codes
     SET used_at = now()
   WHERE user_id = v_uid
     AND code_hash = v_hash
     AND used_at IS NULL
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM public.bump_auth_epoch(v_uid);
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.mfa_recovery_remaining()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT count(*)::integer
    FROM public.mfa_recovery_codes
   WHERE user_id = auth.uid() AND used_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.issue_mfa_recovery_codes() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.consume_mfa_recovery_code(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mfa_recovery_remaining() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_mfa_recovery_codes() TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_mfa_recovery_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mfa_recovery_remaining() TO authenticated;

COMMENT ON TABLE public.mfa_recovery_codes IS
  'E2: one-time MFA recovery codes, HMAC-SHA256 with a DB-only pepper; RLS deny-all.';
COMMENT ON FUNCTION public.consume_mfa_recovery_code(text) IS
  'E2: consume a one-time recovery code for auth.uid(), bump auth_epoch and return true; false for wrong/reused/foreign codes.';
