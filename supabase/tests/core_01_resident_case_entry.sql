-- core_01 — resident case entry: rejected correction, resubmit and gates.
--
-- CORE loop 2. The chosen correction path is rejected -> draft on edit
-- (resident UPDATE under RLS), then draft -> pending through submit_case.
-- The RLS policy already carried 'rejected' in its USING clause; this file
-- pins that contract and the surrounding gates so the UI fix in this loop
-- cannot drift from the database. A direct rejected -> pending write must
-- still be refused by the transition trigger, another resident must not touch
-- the row, and the quota / lapsed / auto-approve paths must keep answering.
BEGIN;
SELECT plan(12);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000d001', 'Core Inst', 'core-inst', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000d003', 'Core Solo', 'core-solo', 'individual', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000d004', 'Core Quota', 'core-quota', 'institution', encode(gen_random_bytes(32), 'hex')),
  ('00000000-0000-0000-0000-00000000d005', 'Core Lapsed', 'core-lapsed', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000d301', '00000000-0000-0000-0000-000000000000', 'core-r@example.com'),
  ('00000000-0000-0000-0000-00000000d302', '00000000-0000-0000-0000-000000000000', 'core-other@example.com'),
  ('00000000-0000-0000-0000-00000000d303', '00000000-0000-0000-0000-000000000000', 'core-solo@example.com'),
  ('00000000-0000-0000-0000-00000000d304', '00000000-0000-0000-0000-000000000000', 'core-quota@example.com'),
  ('00000000-0000-0000-0000-00000000d305', '00000000-0000-0000-0000-000000000000', 'core-lapsed@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000d301','00000000-0000-0000-0000-00000000d302',
  '00000000-0000-0000-0000-00000000d303','00000000-0000-0000-0000-00000000d304',
  '00000000-0000-0000-0000-00000000d305');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d301', 'resident', 'Core R', 'active'),
  ('00000000-0000-0000-0000-00000000d202', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d302', 'resident', 'Core Other', 'active'),
  ('00000000-0000-0000-0000-00000000d203', '00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000d303', 'resident', 'Core Solo', 'active'),
  ('00000000-0000-0000-0000-00000000d204', '00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000d304', 'resident', 'Core Quota', 'active'),
  ('00000000-0000-0000-0000-00000000d205', '00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000d305', 'resident', 'Core Lapsed', 'active');

INSERT INTO subscription_plans (id, name, slug, price_monthly, features, tenant_type) VALUES
  ('00000000-0000-0000-0000-00000000d101', 'Core One', 'core-one', 0, '{"max_cases":1}'::jsonb, 'institution')
ON CONFLICT (id) DO NOTHING;

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000d401', '00000000-0000-0000-0000-00000000d001', 'surgery', 'Core T', '[]'),
  ('00000000-0000-0000-0000-00000000d403', '00000000-0000-0000-0000-00000000d003', 'surgery', 'Core Solo T', '[]'),
  ('00000000-0000-0000-0000-00000000d404', '00000000-0000-0000-0000-00000000d004', 'surgery', 'Core Quota T', '[]'),
  ('00000000-0000-0000-0000-00000000d405', '00000000-0000-0000-0000-00000000d005', 'surgery', 'Core Lapsed T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-000000000001', 'active'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000d101', 'active'),
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-000000000001', 'active')
ON CONFLICT DO NOTHING;

-- Cases: d501 rejected (own), d502 rejected (other resident), d503 pending (own),
-- d504 quota filler, d505 draft (solo), d506 draft (lapsed), d507 rejected (own, direct-write probe).
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified, field_values) VALUES
  ('00000000-0000-0000-0000-00000000d501', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d401', '2026-12-01', 'draft', true, '{"procedure":"old"}'::jsonb),
  ('00000000-0000-0000-0000-00000000d502', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d202', '00000000-0000-0000-0000-00000000d401', '2026-12-01', 'draft', true, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000d503', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d401', '2026-12-01', 'pending', true, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000d504', '00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-00000000d204', '00000000-0000-0000-0000-00000000d404', '2026-12-01', 'draft', true, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000d505', '00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-00000000d203', '00000000-0000-0000-0000-00000000d403', '2026-12-01', 'draft', true, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000d506', '00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-00000000d205', '00000000-0000-0000-0000-00000000d405', '2026-12-01', 'draft', true, '{}'::jsonb),
  ('00000000-0000-0000-0000-00000000d507', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d201', '00000000-0000-0000-0000-00000000d401', '2026-12-01', 'draft', true, '{}'::jsonb);

-- The lapsed tenant's draft has to exist before the subscription lapses: the
-- INSERT guard refuses new cases on a lapsed institution (p2_30 pins that).
UPDATE public.subscriptions SET status = 'past_due'
 WHERE tenant_id = '00000000-0000-0000-0000-00000000d005';

-- SEC-002 blocks a direct rejected INSERT, and the status guard only reaches
-- rejected from pending, so the fixtures walk draft -> pending -> rejected
-- with the same transaction-local GUC the reject_case RPC sets.
UPDATE public.case_entries SET status = 'pending'
 WHERE id IN ('00000000-0000-0000-0000-00000000d501',
              '00000000-0000-0000-0000-00000000d502',
              '00000000-0000-0000-0000-00000000d507');
-- The write-once trigger treats a caller with no JWT claims as a resident and
-- refuses any change to a pending row, so the fixture decisions run as a
-- supervisor (the real reject_case caller). Tests below set the resident claims.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d301","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d001","user_role":"supervisor"}}';
SELECT set_config('app.case_status_rpc', 'reject:00000000-0000-0000-0000-00000000d501', true);
UPDATE public.case_entries SET status = 'rejected' WHERE id = '00000000-0000-0000-0000-00000000d501';
SELECT set_config('app.case_status_rpc', 'reject:00000000-0000-0000-0000-00000000d502', true);
UPDATE public.case_entries SET status = 'rejected' WHERE id = '00000000-0000-0000-0000-00000000d502';
SELECT set_config('app.case_status_rpc', 'reject:00000000-0000-0000-0000-00000000d507', true);
UPDATE public.case_entries SET status = 'rejected' WHERE id = '00000000-0000-0000-0000-00000000d507';
SELECT set_config('app.case_status_rpc', '', true);

-- ---------------------------------------------------------------------------
-- Resident corrects their own rejected case (rejected -> draft on edit).
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d301","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d001","user_role":"resident"}}';

WITH upd AS (
  UPDATE public.case_entries
     SET field_values = '{"procedure":"fixed"}'::jsonb, status = 'draft'
   WHERE id = '00000000-0000-0000-0000-00000000d501'
   RETURNING 1
)
SELECT is((SELECT count(*) FROM upd), 1::bigint,
  'resident can correct their own rejected case and save it as a draft');

SELECT is(
  (SELECT field_values->>'procedure' FROM public.case_entries WHERE id = '00000000-0000-0000-0000-00000000d501'),
  'fixed',
  'the correction is persisted'
);

-- Direct rejected -> pending must still be refused.
SELECT throws_ok($$
  UPDATE public.case_entries SET status = 'pending'
   WHERE id = '00000000-0000-0000-0000-00000000d507'
$$, 'P0001', NULL, 'a resident cannot jump rejected -> pending directly');

-- Another resident's rejected case is not writable.
WITH upd AS (
  UPDATE public.case_entries SET status = 'draft'
   WHERE id = '00000000-0000-0000-0000-00000000d502'
   RETURNING 1
)
SELECT is((SELECT count(*) FROM upd), 0::bigint,
  'another resident cannot edit a rejected case');

-- A pending case is not editable by the resident. The write-once trigger is
-- the authority here (RLS lets the row through), so it must raise 42501.
SELECT throws_ok($$
  UPDATE public.case_entries SET field_values = '{}'::jsonb
   WHERE id = '00000000-0000-0000-0000-00000000d503'
$$, '42501', NULL, 'a pending case is read-only for the resident');

-- ---------------------------------------------------------------------------
-- Resubmit through the RPC (draft -> pending).
-- ---------------------------------------------------------------------------
SELECT is(
  public.submit_case('00000000-0000-0000-0000-00000000d501')->>'status',
  'pending',
  'submit_case moves the corrected case to pending'
);
RESET ROLE;

SELECT is(
  (SELECT status FROM public.case_entries WHERE id = '00000000-0000-0000-0000-00000000d501'),
  'pending',
  'the resubmitted case is pending'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.audit_logs
     WHERE resource_id = '00000000-0000-0000-0000-00000000d501'
       AND resource_type = 'case_entries'
  ),
  'the correction and resubmission leave an audit row'
);

-- Individual tenant auto-approves on submit.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d303","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d003","user_role":"resident"}}';
SELECT is(
  public.submit_case('00000000-0000-0000-0000-00000000d505')->>'status',
  'approved',
  'individual tenant submission auto-approves'
);
RESET ROLE;

-- Lapsed subscription refuses the submit.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d305","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d005","user_role":"resident"}}';
SELECT throws_ok($$
  SELECT public.submit_case('00000000-0000-0000-0000-00000000d506')
$$, '42501', NULL, 'a lapsed subscription refuses submission');
RESET ROLE;

-- Quota: the plan allows one case; the filler is the first, the next insert fails.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000d304","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000d004","user_role":"resident"}}';
SET LOCAL ROLE authenticated;
SELECT throws_ok($$
  INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
  VALUES ('00000000-0000-0000-0000-00000000d004','00000000-0000-0000-0000-00000000d204','00000000-0000-0000-0000-00000000d404','2026-12-02','draft',true)
$$, 'P0001', NULL, 'the case quota refuses the next insert');

SELECT is(
  (SELECT allowed FROM public.check_case_quota('00000000-0000-0000-0000-00000000d004')),
  false,
  'check_case_quota reports the tenant as over quota'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
