-- core_02 — supervisor decisions: one decision resolves the queue, and a
-- resubmission starts a fresh review cycle.
--
-- CORE loop 3. Two defects from CORE-1:
--   G3: approval rows for supervisors who did not act stayed pending after
--       another supervisor decided the case.
--   Resubmission after rejection left the previous cycle's rows in place, so
--       the new review cycle had no pending rows.
-- The decision RPCs keep FOR UPDATE + status check, so a second reviewer gets
-- already_reviewed instead of a second decision.
BEGIN;
SELECT plan(12);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-00000000e0e1', 'Core Review', 'core-review', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-00000000e0a1', '00000000-0000-0000-0000-000000000000', 'core3-r@example.com'),
  ('00000000-0000-0000-0000-00000000e0a2', '00000000-0000-0000-0000-000000000000', 'core3-s1@example.com'),
  ('00000000-0000-0000-0000-00000000e0a3', '00000000-0000-0000-0000-000000000000', 'core3-s2@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-00000000e0a1','00000000-0000-0000-0000-00000000e0a2',
  '00000000-0000-0000-0000-00000000e0a3');
INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-00000000e0b1', '00000000-0000-0000-0000-00000000e0e1', '00000000-0000-0000-0000-00000000e0a1', 'resident', 'Core R', 'active'),
  ('00000000-0000-0000-0000-00000000e0b2', '00000000-0000-0000-0000-00000000e0e1', '00000000-0000-0000-0000-00000000e0a2', 'supervisor', 'Core S1', 'active'),
  ('00000000-0000-0000-0000-00000000e0b3', '00000000-0000-0000-0000-00000000e0e1', '00000000-0000-0000-0000-00000000e0a3', 'supervisor', 'Core S2', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-00000000e0c1', '00000000-0000-0000-0000-00000000e0e1', 'surgery', 'Core Review T', '[]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO subscriptions (tenant_id, plan_id, status) VALUES
  ('00000000-0000-0000-0000-00000000e0e1', '00000000-0000-0000-0000-000000000001', 'active')
ON CONFLICT DO NOTHING;

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified) VALUES
  ('00000000-0000-0000-0000-00000000e0d1', '00000000-0000-0000-0000-00000000e0e1', '00000000-0000-0000-0000-00000000e0b1', '00000000-0000-0000-0000-00000000e0c1', '2026-12-01', 'pending', true),
  ('00000000-0000-0000-0000-00000000e0d2', '00000000-0000-0000-0000-00000000e0e1', '00000000-0000-0000-0000-00000000e0b1', '00000000-0000-0000-0000-00000000e0c1', '2026-12-01', 'pending', true);

INSERT INTO approval_requests (entry_id, supervisor_id, tenant_id, status) VALUES
  ('00000000-0000-0000-0000-00000000e0d1', '00000000-0000-0000-0000-00000000e0b2', '00000000-0000-0000-0000-00000000e0e1', 'pending'),
  ('00000000-0000-0000-0000-00000000e0d1', '00000000-0000-0000-0000-00000000e0b3', '00000000-0000-0000-0000-00000000e0e1', 'pending'),
  ('00000000-0000-0000-0000-00000000e0d2', '00000000-0000-0000-0000-00000000e0b2', '00000000-0000-0000-0000-00000000e0e1', 'pending'),
  ('00000000-0000-0000-0000-00000000e0d2', '00000000-0000-0000-0000-00000000e0b3', '00000000-0000-0000-0000-00000000e0e1', 'pending');

-- ---------------------------------------------------------------------------
-- Approve as S1; S2's row must resolve with the case.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e0a2","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e0e1","user_role":"supervisor"}}';

SELECT is(
  public.approve_case('00000000-0000-0000-0000-00000000e0d1', '00000000-0000-0000-0000-00000000e0a2', 'Looks good')->>'success',
  'true',
  'supervisor approves a pending case'
);

SELECT is(
  (SELECT status FROM public.case_entries WHERE id = '00000000-0000-0000-0000-00000000e0d1'),
  'approved',
  'the case becomes approved'
);

SELECT is(
  (SELECT status || ':' || COALESCE(comment, '') FROM public.approval_requests
    WHERE entry_id = '00000000-0000-0000-0000-00000000e0d1'
      AND supervisor_id = '00000000-0000-0000-0000-00000000e0b2'),
  'approved:Looks good',
  'the acting supervisor''s row keeps the decision comment'
);

SELECT is(
  (SELECT status || ':' || (resolved_at IS NOT NULL)::text FROM public.approval_requests
    WHERE entry_id = '00000000-0000-0000-0000-00000000e0d1'
      AND supervisor_id = '00000000-0000-0000-0000-00000000e0b3'),
  'approved:true',
  'the non-acting supervisor''s row is resolved with the case'
);

-- A second reviewer cannot decide the same case.
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e0a3","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e0e1","user_role":"supervisor"}}';
SELECT is(
  public.approve_case('00000000-0000-0000-0000-00000000e0d1', '00000000-0000-0000-0000-00000000e0a3', 'Late')->>'code',
  'already_reviewed',
  'a second reviewer gets already_reviewed'
);

-- ---------------------------------------------------------------------------
-- Reject as S1; S2's row must resolve rejected.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e0a2","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e0e1","user_role":"supervisor"}}';
SELECT is(
  public.reject_case('00000000-0000-0000-0000-00000000e0d2', '00000000-0000-0000-0000-00000000e0a2', 'Needs revision')->>'success',
  'true',
  'supervisor rejects a pending case'
);

SELECT is(
  (SELECT status FROM public.case_entries WHERE id = '00000000-0000-0000-0000-00000000e0d2'),
  'rejected',
  'the case becomes rejected'
);

SELECT is(
  (SELECT status || ':' || (resolved_at IS NOT NULL)::text FROM public.approval_requests
    WHERE entry_id = '00000000-0000-0000-0000-00000000e0d2'
      AND supervisor_id = '00000000-0000-0000-0000-00000000e0b3'),
  'rejected:true',
  'the non-acting supervisor''s row is resolved rejected'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.audit_logs
     WHERE resource_id IN ('00000000-0000-0000-0000-00000000e0d1','00000000-0000-0000-0000-00000000e0d2')
       AND resource_type = 'case_entries'
  ),
  'approve and reject leave audit rows'
);

-- ---------------------------------------------------------------------------
-- Resubmission after rejection: new pending rows for the new cycle.
-- ---------------------------------------------------------------------------
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-00000000e0a1","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-00000000e0e1","user_role":"resident"}}';
SELECT is(
  public.submit_case('00000000-0000-0000-0000-00000000e0d2')->>'status',
  'pending',
  'the resident resubmits the rejected case'
);
RESET ROLE;

SELECT lives_ok($$
  SELECT public.ensure_pending_approvals('00000000-0000-0000-0000-00000000e0d2')
$$, 'the resubmission opens a fresh approval queue');

SELECT is(
  (SELECT count(*) FROM public.approval_requests
    WHERE entry_id = '00000000-0000-0000-0000-00000000e0d2' AND status = 'pending'),
  2::bigint,
  'both supervisors are pending again for the new cycle'
);

SELECT * FROM finish();
ROLLBACK;
