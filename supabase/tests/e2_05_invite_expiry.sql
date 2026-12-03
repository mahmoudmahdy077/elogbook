-- E2 loop 6: invite expiry.
--
-- An invite is only a grant while it is pending and unexpired. An expired or
-- already-consumed invite must not place a new account in the inviting tenant,
-- and acceptance must be explicit (the auth trigger no longer marks an invite
-- accepted the moment Supabase creates the invited auth user).
BEGIN;
SELECT plan(9);

-- Fixtures ------------------------------------------------------------------
INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000e6b1', 'E2 Invite Tenant', 'e2-invite', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-00000000e6b2', 'E2 Global', 'global-community', 'individual', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (slug) DO NOTHING;

-- Expired pending invite ----------------------------------------------------
INSERT INTO tenant_invites (tenant_id, email, role, status, created_at, expires_at)
VALUES ('00000000-0000-0000-0000-00000000e6b1', 'e2-expired@example.com', 'supervisor', 'pending', now() - interval '8 days', now() - interval '1 day');

INSERT INTO auth.users (id, instance_id, email)
VALUES ('00000000-0000-0000-0000-00000000e6a1', '00000000-0000-0000-0000-000000000000', 'e2-expired@example.com');

SELECT is(
  (SELECT tenant_id FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e6a1'),
  (SELECT id FROM public.tenants WHERE slug = 'global-community'),
  'an expired invite does not place the new profile in the inviting tenant'
);

SELECT is(
  (SELECT status FROM public.tenant_invites WHERE email = 'e2-expired@example.com'),
  'expired',
  'the expired pending invite is marked expired when it is skipped'
);

-- Valid pending invite ------------------------------------------------------
INSERT INTO tenant_invites (tenant_id, email, role, status, expires_at)
VALUES ('00000000-0000-0000-0000-00000000e6b1', 'e2-valid@example.com', 'supervisor', 'pending', now() + interval '7 days');

INSERT INTO auth.users (id, instance_id, email)
VALUES ('00000000-0000-0000-0000-00000000e6a2', '00000000-0000-0000-0000-000000000000', 'e2-valid@example.com');

SELECT is(
  (SELECT tenant_id FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e6a2'),
  '00000000-0000-0000-0000-00000000e6b1'::uuid,
  'a valid invite places the new profile in the inviting tenant'
);

SELECT is(
  (SELECT role FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e6a2'),
  'supervisor',
  'the invited role is applied'
);

SELECT is(
  (SELECT status FROM public.tenant_invites WHERE email = 'e2-valid@example.com'),
  'pending',
  'creating the invited auth user does not consume the invite'
);

-- Explicit acceptance -------------------------------------------------------
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000e6a2', 'role', 'authenticated')::text,
  true
);

SELECT is(
  public.accept_tenant_invite(),
  'accepted',
  'a valid pending invite is accepted for the signed-in invitee'
);

SELECT is(
  (SELECT status || ':' || COALESCE(consumed_by::text, '')) FROM public.tenant_invites WHERE email = 'e2-valid@example.com'),
  'accepted:00000000-0000-0000-0000-00000000e6a2',
  'acceptance records the consuming account'
);

-- An accepted (already-used) invite cannot be claimed by another signup ------
INSERT INTO tenant_invites (tenant_id, email, role, status, accepted_at, consumed_by, expires_at)
VALUES ('00000000-0000-0000-0000-00000000e6b1', 'e2-reused@example.com', 'supervisor', 'accepted', now(), '00000000-0000-0000-0000-00000000e6a2', now() + interval '7 days');

INSERT INTO auth.users (id, instance_id, email)
VALUES ('00000000-0000-0000-0000-00000000e6a3', '00000000-0000-0000-0000-000000000000', 'e2-reused@example.com');

SELECT is(
  (SELECT tenant_id FROM public.profiles WHERE user_id = '00000000-0000-0000-0000-00000000e6a3'),
  (SELECT id FROM public.tenants WHERE slug = 'global-community'),
  'an already-consumed invite does not bind a later signup'
);

-- Expired acceptance is refused --------------------------------------------
INSERT INTO tenant_invites (tenant_id, email, role, status, expires_at)
VALUES ('00000000-0000-0000-0000-00000000e6b1', 'e2-late@example.com', 'supervisor', 'pending', now() + interval '1 day');

INSERT INTO auth.users (id, instance_id, email)
VALUES ('00000000-0000-0000-0000-00000000e6a4', '00000000-0000-0000-0000-000000000000', 'e2-late@example.com');

-- Expire it after the profile was created but before it is accepted.
UPDATE tenant_invites SET expires_at = now() - interval '1 second' WHERE email = 'e2-late@example.com';

SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000000e6a4', 'role', 'authenticated')::text,
  true
);

SELECT is(
  public.accept_tenant_invite(),
  'expired',
  'acceptance of an expired invite is refused'
);

SELECT * FROM finish();
ROLLBACK;
