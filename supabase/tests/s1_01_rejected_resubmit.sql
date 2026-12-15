-- s1_01 — rejected case correction and resubmission (S1 loop 1).
--
-- The chosen path is rejected -> draft on edit (resident UPDATE under RLS and
-- the status guard), then draft -> pending through submit_case. submit_case
-- also accepts a rejected row and reopens it to draft internally, so the
-- direct-resubmit button follows the same transition. This pins the DB half
-- of the contract alongside the web/mobile UI and route tests.
BEGIN;
SELECT plan(8);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000f001', 'S1 Inst', 's1-inst', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-000000000000', 's1-r@example.com'),
  ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-000000000000', 's1-s@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN
  ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-00000000f102');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f101', 'resident', 'S1 R', 'active'),
  ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f102', 'supervisor', 'S1 S', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000f301', '00000000-0000-0000-0000-00000000f001', 'surgery', 'S1 T', '[]')
ON CONFLICT (id) DO NOTHING;

-- Two pending rows, then rejected through the real reject_case RPC.
INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f301', '2026-12-01', '{"procedure":"old"}'::jsonb, 'pending', true),
  ('00000000-0000-0000-0000-00000000f402', '00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-00000000f301', '2026-12-02', '{"procedure":"old"}'::jsonb, 'pending', true)
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"supervisor"}}';
SELECT is(
  (public.reject_case('00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f102', 'fix and resubmit')->>'success'),
  'true',
  'supervisor rejects the first case'
);
SELECT is(
  (public.reject_case('00000000-0000-0000-0000-00000000f402', '00000000-0000-0000-0000-00000000f102', 'resubmit as-is')->>'success'),
  'true',
  'supervisor rejects the second case'
);

-- Resident corrects the first rejected case: rejected -> draft on edit.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000f101","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000f001","user_role":"resident"}}';
WITH upd AS (
  UPDATE public.case_entries
     SET field_values = '{"procedure":"fixed"}'::jsonb, status = 'draft'
   WHERE id = '00000000-0000-0000-0000-00000000f401'
   RETURNING 1
)
SELECT is((SELECT count(*) FROM upd), 1::bigint,
  'resident can correct their own rejected case and save it as a draft');

SELECT is(
  (SELECT field_values->>'procedure' FROM public.case_entries WHERE id = '00000000-0000-0000-0000-00000000f401'),
  'fixed',
  'the correction is persisted'
);

-- Direct rejected -> pending must stay refused; submit_case owns the submit.
SELECT throws_ok($$
  UPDATE public.case_entries SET status = 'pending'
   WHERE id = '00000000-0000-0000-0000-00000000f402'
$$, NULL, NULL, 'a resident cannot jump rejected -> pending directly');

SELECT is(
  public.submit_case('00000000-0000-0000-0000-00000000f401')->>'status',
  'pending',
  'submit_case moves the corrected draft to pending'
);

SELECT is(
  public.submit_case('00000000-0000-0000-0000-00000000f402')->>'status',
  'pending',
  'submit_case also reopens and resubmits a rejected case directly'
);

SELECT is(
  (SELECT count(*) FROM public.case_entries
    WHERE id IN ('00000000-0000-0000-0000-00000000f401', '00000000-0000-0000-0000-00000000f402')
      AND status = 'pending'),
  2::bigint,
  'both cases are pending after resubmission'
);

ROLLBACK;
