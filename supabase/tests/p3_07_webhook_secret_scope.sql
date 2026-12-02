-- p3_07 — the dispatch helper must read the real webhook secret, and anon
-- must not hold SELECT on the decrypting view.
--
-- store_tenant_webhook writes the placeholder 'encrypted' into the plaintext
-- column and the real value into secret_enc. A dispatcher that selects
-- `secret` from the base table therefore signs every delivery with the same
-- constant, so receivers cannot verify it and anyone can forge it.
-- get_tenant_webhook_secret is service-role-only and decrypts secret_enc.
BEGIN;
SELECT plan(5);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-0000000002a1', 'Webhook Secret Tenant', 'webhook-secret-tenant', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

SELECT set_config('app.encryption_key', 'test-encryption-key', false);

INSERT INTO public.tenant_webhooks (id, tenant_id, url, events, secret, secret_enc, is_active)
VALUES (
  '00000000-0000-0000-0000-0000000002b1',
  '00000000-0000-0000-0000-0000000002a1',
  'https://example.com/hooks/cases',
  ARRAY['case.submitted'],
  'encrypted',
  extensions.pgp_sym_encrypt('real-webhook-secret', 'test-encryption-key'),
  true
)
ON CONFLICT (id) DO UPDATE
  SET secret = EXCLUDED.secret,
      secret_enc = EXCLUDED.secret_enc;

SELECT is(
  has_table_privilege('anon', 'public.secret_tenant_webhooks', 'SELECT'),
  false,
  'anon holds no SELECT on the decrypting webhook view'
);

SET LOCAL ROLE service_role;
SET LOCAL request.jwt.claims TO '{"role":"service_role"}';
SELECT is(
  public.get_tenant_webhook_secret('00000000-0000-0000-0000-0000000002b1'),
  'real-webhook-secret',
  'service_role reads the decrypted secret'
);
SELECT is(
  (SELECT secret FROM public.tenant_webhooks WHERE id = '00000000-0000-0000-0000-0000000002b1'),
  'encrypted',
  'the plaintext column keeps the placeholder, so the base read is never the secret'
);
RESET ROLE;

SELECT is(
  has_function_privilege('authenticated', 'public.get_tenant_webhook_secret(uuid)', 'EXECUTE'),
  false,
  'a tenant user cannot execute the secret-reading RPC'
);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000002c1","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000002a1","user_role":"resident"}}';
SELECT is(
  (SELECT count(*) FROM public.secret_tenant_webhooks),
  0::bigint,
  'a resident of the tenant still cannot read webhook secrets through the view'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
