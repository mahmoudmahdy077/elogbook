-- E2 loop 3: auth_epoch revocation.
--
-- A role, tenant or status change must bump the user's auth_epoch so a token
-- minted before the change (app_metadata.auth_epoch) no longer matches
-- profiles.auth_epoch and the server can reject it. Missing claim = 0, so
-- tokens issued before this migration keep working until a real bump.
BEGIN;
SELECT plan(5);

INSERT INTO auth.users (id, instance_id, email)
VALUES ('00000000-0000-0000-0000-00000000e2a1', '00000000-0000-0000-0000-000000000000', 'e2-epoch@example.com')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000e2b1', 'E2 Epoch', 'e2-epoch', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id = '00000000-0000-0000-0000-00000000e2a1';
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status)
VALUES ('00000000-0000-0000-0000-00000000e2c1', '00000000-0000-0000-0000-00000000e2b1', '00000000-0000-0000-0000-00000000e2a1', 'resident', 'E2 Epoch', 'active');

SELECT is((SELECT auth_epoch FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e2a1'), 0,
  'a new profile starts at auth_epoch 0');

UPDATE public.profiles SET role = 'supervisor' WHERE user_id = '00000000-0000-0000-0000-00000000e2a1';
SELECT is((SELECT auth_epoch FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e2a1'), 1,
  'a role change bumps auth_epoch');
SELECT is((SELECT (raw_app_meta_data->>'auth_epoch')::int FROM auth.users WHERE id = '00000000-0000-0000-0000-00000000e2a1'), 1,
  'the JWT app_metadata mirrors the epoch');

UPDATE public.profiles SET full_name = 'E2 Epoch Renamed' WHERE user_id = '00000000-0000-0000-0000-00000000e2a1';
SELECT is((SELECT auth_epoch FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e2a1'), 1,
  'an unrelated profile update does not bump the epoch');

UPDATE public.profiles SET status = 'deactivated' WHERE user_id = '00000000-0000-0000-0000-00000000e2a1';
SELECT is((SELECT auth_epoch FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e2a1'), 2,
  'a status change bumps auth_epoch');

ROLLBACK;
