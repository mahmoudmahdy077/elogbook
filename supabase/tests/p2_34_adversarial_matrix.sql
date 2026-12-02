-- p2_34 — E1 Loop 8 adversarial matrix (H1–H7).
--
-- Every row is an attack attempt against the deployed policies/RPCs, not a
-- re-run of the positive tests. Cross-tenant where the fix should hold and
-- cross-role where the role gate is the control.
BEGIN;
SELECT plan(16);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000f001', 'Adv A', 'adv-a', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000f002', 'Adv B', 'adv-b', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-000000000000', 'adv-a1@example.com'),
  ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-000000000000', 'adv-a2@example.com'),
  ('00000000-0000-0000-0000-00000000f103', '00000000-0000-0000-0000-000000000000', 'adv-sup@example.com'),
  ('00000000-0000-0000-0000-00000000f104', '00000000-0000-0000-0000-000000000000', 'adv-admin@example.com'),
  ('00000000-0000-0000-0000-00000000f105', '00000000-0000-0000-0000-000000000000', 'adv-b1@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000f101','00000000-0000-0000-0000-00000000f102',
  '00000000-0000-0000-0000-00000000f103','00000000-0000-0000-0000-00000000f104',
  '00000000-0000-0000-0000-00000000f105');
-- institution_admin profiles require a verified MFA factor in this schema.
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-00000000f104', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f101', 'resident', 'Adv A1', 'active'),
  ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f102', 'resident', 'Adv A2', 'active'),
  ('00000000-0000-0000-0000-00000000f203', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f103', 'supervisor', 'Adv Sup', 'active'),
  ('00000000-0000-0000-0000-00000000f204', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f104', 'institution_admin', 'Adv Admin', 'active'),
  ('00000000-0000-0000-0000-00000000f205', '00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000f105', 'resident', 'Adv B1', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000f001', 'surgery', 'Adv A T', '[]'),
  ('00000000-0000-0000-0000-00000000f302', '00000000-0000-0000-0000-00000000f002', 'surgery', 'Adv B T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f301', '2026-12-01', '{}'::jsonb, 'pending', true),
  ('00000000-0000-0000-0000-00000000f402', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f301', '2026-12-02', '{}'::jsonb, 'pending', true),
  ('00000000-0000-0000-0000-00000000f403', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-00000000f301', '2026-12-03', '{}'::jsonb, 'pending', true),
  ('00000000-0000-0000-0000-00000000f404', '00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-00000000f205', '00000000-0000-0000-0000-00000000f302', '2026-12-04', '{}'::jsonb, 'pending', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO approval_requests (id, entry_id, tenant_id, supervisor_id, status, comment) VALUES
  ('00000000-0000-0000-0000-00000000f501', '00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f203', 'pending', 'needs review')
ON CONFLICT (id) DO NOTHING;

INSERT INTO payments (id, tenant_id, amount, currency, status) VALUES
  ('00000000-0000-0000-0000-00000000f601', '00000000-0000-0000-0000-00000000f001', 25.00, 'usd', 'completed')
ON CONFLICT (id) DO NOTHING;

INSERT INTO comments (id, entry_id, tenant_id, author_id, body) VALUES
  ('00000000-0000-0000-0000-00000000f701', '00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f201', 'mine')
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.objects (id, bucket_id, name) VALUES
  ('00000000-0000-0000-0000-00000000f801', 'case-attachments', 'adv-a/00000000-0000-0000-0000-00000000f401/a.pdf'),
  ('00000000-0000-0000-0000-00000000f802', 'case-attachments', 'adv-b/00000000-0000-0000-0000-00000000f404/b.pdf')
ON CONFLICT (id) DO NOTHING;

-- H1/H2: the dangerous functions are gone, not merely revoked.
SELECT ok(to_regprocedure('public.sync_pull_changes(text,uuid,timestamptz,int)') IS NULL,
  'H1: sync_pull_changes does not exist');
SELECT ok(to_regprocedure('public.get_case_stats(uuid,uuid,date,date)') IS NULL,
  'H2: 4-arg get_case_stats does not exist');

-- H3: same-tenant resident cannot read another resident's approval request.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-00000000f401'), 0::bigint,
  'H3: resident B cannot read resident A rejection/approval row');
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"supervisor"}}';
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-00000000f401'), 1::bigint,
  'H3: supervisor keeps the tenant inbox');
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f105","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f002","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM public.approval_requests WHERE entry_id='00000000-0000-0000-0000-00000000f401'), 0::bigint,
  'H3: tenant B resident cannot read tenant A approval row');

-- H4: residents cannot read payment amounts/history; admin can.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"resident"}}';
SELECT is((SELECT count(*) FROM public.payments WHERE tenant_id='00000000-0000-0000-0000-00000000f001'), 0::bigint,
  'H4: resident cannot read tenant payments');
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f104","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"institution_admin"}}';
SELECT is((SELECT count(*) FROM public.payments WHERE tenant_id='00000000-0000-0000-0000-00000000f001'), 1::bigint,
  'H4: institution_admin reads tenant payments');

-- H5: ownership columns are pinned, body edits still work.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"resident"}}';
SELECT throws_ok($$UPDATE public.comments SET author_id='00000000-0000-0000-0000-00000000f202' WHERE id='00000000-0000-0000-0000-00000000f701'$$,
  '42501', NULL, 'H5: author cannot transfer comment ownership');
SELECT lives_ok($$UPDATE public.comments SET body='edited' WHERE id='00000000-0000-0000-0000-00000000f701'$$,
  'H5: author can still edit the body');

-- H6: no direct final-state write, and the RPC GUC does not leak to a second row.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"supervisor"}}';
SELECT throws_ok($$UPDATE public.case_entries SET status='approved' WHERE id='00000000-0000-0000-0000-00000000f403'$$,
  '42501', NULL, 'H6: supervisor direct pending -> approved is denied');
SELECT is((public.approve_case('00000000-0000-0000-0000-00000000f401','00000000-0000-0000-0000-00000000f103','ok') ->> 'success'),
  'true', 'H6: approve_case still works for one row');
SELECT throws_ok($$UPDATE public.case_entries SET status='approved' WHERE id='00000000-0000-0000-0000-00000000f402'$$,
  '42501', NULL, 'H6: the approval GUC does not authorize a second row');

-- H6 hardening guard: only the three trusted functions and the trigger read the GUC.
SELECT is(
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosrc LIKE '%app.case_status_rpc%'),
  4::bigint,
  'H6: no new function reads or writes app.case_status_rpc');

-- H7: a resident cannot move an object into another resident's case folder.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"resident"}}';
SELECT throws_ok($$UPDATE storage.objects SET name='adv-a/00000000-0000-0000-0000-00000000f403/stolen.pdf' WHERE id='00000000-0000-0000-0000-00000000f801'$$,
  '42501', NULL, 'H7: owner cannot move an object into another resident case folder');
SELECT lives_ok($$UPDATE storage.objects SET name='adv-a/00000000-0000-0000-0000-00000000f401/renamed.pdf' WHERE id='00000000-0000-0000-0000-00000000f801'$$,
  'H7: owner can still rename inside their own case folder');
SELECT is((SELECT count(*) FROM storage.objects WHERE name LIKE 'adv-b/%'), 0::bigint,
  'H7: tenant A resident cannot read a tenant B storage path');

ROLLBACK;
