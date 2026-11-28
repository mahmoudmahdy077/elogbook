-- p2_23 — mobile PHI audit RPC writes a tenant/user-scoped row and validates input.
BEGIN;
SELECT plan(3);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt)
VALUES ('00000000-0000-0000-0000-0000000002d1', 'Audit Tenant', 'audit-tenant', 'individual', 'salt-audit')
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email)
VALUES ('00000000-0000-0000-0000-0000000002e1', '00000000-0000-0000-0000-000000000000', 'audit@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id = '00000000-0000-0000-0000-0000000002e1';
INSERT INTO profiles (id, tenant_id, user_id, role, full_name)
VALUES ('00000000-0000-0000-0000-0000000003e1', '00000000-0000-0000-0000-0000000002d1', '00000000-0000-0000-0000-0000000002e1', 'resident', 'Audit Resident');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-0000000002e1","app_metadata":{"tenant_id":"00000000-0000-0000-0000-0000000002d1","user_role":"resident"}}';

SELECT lives_ok(
  $$SELECT public.log_phi_access('case_entries', '00000000-0000-0000-0000-0000000009e1', 'read', repeat('a', 64))$$,
  'authenticated member can write a PHI access row'
);

SELECT is(
  (SELECT count(*) FROM public.audit_logs WHERE action = 'phi_read' AND user_id = '00000000-0000-0000-0000-0000000002e1'),
  1::bigint,
  'the audit row is stored with the caller'
);

SELECT throws_ok(
  $$SELECT public.log_phi_access('tenants', '00000000-0000-0000-0000-0000000009e1', 'read', repeat('a', 64))$$,
  NULL,
  'arbitrary tables are rejected'
);

ROLLBACK;
