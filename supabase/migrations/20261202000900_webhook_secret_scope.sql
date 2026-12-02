-- 20261202000900_webhook_secret_scope.sql
--
-- The tenant-webhook dispatcher read `tenant_webhooks.secret` and signed each
-- delivery with it. Since 00074 that column is the placeholder 'encrypted'
-- whenever app.encryption_key is set; the real value lives in secret_enc. Every
-- tenant therefore signed with the same constant: receivers could not verify a
-- delivery and anyone could forge one.
--
-- get_tenant_webhook_secret() is the service-role-only read path. It decrypts
-- secret_enc with the database key (falling back to the plaintext column only
-- when the key is unset, which is the local/dev mode of store_tenant_webhook).
--
-- The 20261028 restore grant gave anon SELECT on every table and view; the
-- decrypting view's WHERE clause blocks rows today, but anon must not hold the
-- grant at all. Revoke it while the webhook surface is in scope.
--
-- destructive: no — one function and one revoke; existing rows are unchanged.

CREATE OR REPLACE FUNCTION public.get_tenant_webhook_secret(p_webhook_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_secret TEXT;
  v_key TEXT := current_setting('app.encryption_key', true);
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'get_tenant_webhook_secret: service role required'
      USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(
           CASE
             WHEN v_key IS NOT NULL AND v_key <> '' AND secret_enc IS NOT NULL
             THEN extensions.pgp_sym_decrypt(secret_enc, v_key)
           END,
           secret
         )
    INTO v_secret
    FROM public.tenant_webhooks
   WHERE id = p_webhook_id;

  RETURN v_secret;
END;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_webhook_secret(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tenant_webhook_secret(UUID) TO service_role;

REVOKE ALL ON public.secret_tenant_webhooks FROM anon;
