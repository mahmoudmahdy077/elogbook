-- p2_35 — the lapsed INSERT guard must read the LATEST subscription row.
--
-- Billing history keeps an old unpaid/canceled row next to a current active
-- one (00055 dropped UNIQUE(tenant_id) and kept a partial unique index). The
-- RESTRICTIVE lapsed policy must match block_lapsed_tenant_submit, which
-- orders by created_at DESC LIMIT 1; a NOT EXISTS over every row would lock a
-- paying tenant out of case logging.
BEGIN;
SELECT plan(4);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000a001', 'Lapsed Latest', 'lapsed-latest', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000a002', 'Lapsed Current', 'lapsed-current', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000a101', '00000000-0000-0000-0000-000000000000', 'lapsed-latest@example.com'),
  ('00000000-0000-0000-0000-00000000a102', '00000000-0000-0000-0000-000000000000', 'lapsed-current@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000a101','00000000-0000-0000-0000-00000000a102');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000a201', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000a101', 'resident', 'Latest R', 'active'),
  ('00000000-0000-0000-0000-00000000a202', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-00000000a102', 'resident', 'Current R', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000a301', '00000000-0000-0000-0000-00000000a001', 'surgery', 'Latest T', '[]'),
  ('00000000-0000-0000-0000-00000000a302', '00000000-0000-0000-0000-00000000a002', 'surgery', 'Current T', '[]')
ON CONFLICT (id) DO NOTHING;

-- Tenant 1: old unpaid, then a newer active subscription (the paying tenant).
INSERT INTO subscriptions (id, tenant_id, plan_id, status, created_at) VALUES
  ('00000000-0000-0000-0000-00000000a401', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-000000000001', 'unpaid', NOW() - INTERVAL '10 days'),
  ('00000000-0000-0000-0000-00000000a402', '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-000000000001', 'active', NOW() - INTERVAL '1 day')
ON CONFLICT (id) DO NOTHING;

-- Tenant 2: old active, then a newer past_due subscription (genuinely lapsed).
INSERT INTO subscriptions (id, tenant_id, plan_id, status, created_at) VALUES
  ('00000000-0000-0000-0000-00000000a403', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-000000000001', 'unpaid', NOW() - INTERVAL '10 days'),
  ('00000000-0000-0000-0000-00000000a404', '00000000-0000-0000-0000-00000000a002', '00000000-0000-0000-0000-000000000001', 'past_due', NOW() - INTERVAL '1 day')
ON CONFLICT (id) DO NOTHING;

-- Paying tenant: draft insert and submit_case both work.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000a101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000a001","user_role":"resident"}}';
SELECT lives_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified, client_operation_id)
  VALUES ('00000000-0000-0000-0000-00000000a001','00000000-0000-0000-0000-00000000a201','00000000-0000-0000-0000-00000000a301','2026-12-05','draft',true,'p235-latest')
$$,'old unpaid row does not block a tenant whose latest subscription is active');
SELECT is(
  (SELECT status FROM public.case_entries WHERE client_operation_id = 'p235-latest'),
  'draft',
  'the draft row was written'
);
SELECT is(
  (SELECT public.submit_case((SELECT id FROM public.case_entries WHERE client_operation_id = 'p235-latest')) ->> 'status'),
  'pending',
  'submit_case still moves it to pending'
);

-- Genuinely lapsed tenant: the latest row is past_due, so the insert is denied.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000a102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000a002","user_role":"resident"}}';
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000a002','00000000-0000-0000-0000-00000000a202','00000000-0000-0000-0000-00000000a302','2026-12-05','draft',true)
$$,'42501',NULL,'a newer past_due subscription still blocks the insert');

ROLLBACK;
