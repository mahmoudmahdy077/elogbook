-- s1_03 — S1-L31: get_analytics_data monthly_approval_rate returns null for
-- months with no approve/reject decisions (so the UI average ignores them),
-- keeps a real 0 rate for a month where every decision was a rejection, and
-- keeps the 12-month series and execution grants intact.
BEGIN;
SELECT plan(7);

INSERT INTO tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
  ('00000000-0000-0000-0000-000000131001', 'S1 Approval Rate', 's1-approval-rate', 'institution', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (id) DO NOTHING;

INSERT INTO auth.users (id, instance_id, email) VALUES
  ('00000000-0000-0000-0000-000000131101', '00000000-0000-0000-0000-000000000000', 's1ar-res@example.com'),
  ('00000000-0000-0000-0000-000000131102', '00000000-0000-0000-0000-000000000000', 's1ar-sup@example.com'),
  ('00000000-0000-0000-0000-000000131103', '00000000-0000-0000-0000-000000000000', 's1ar-dir@example.com')
ON CONFLICT (id) DO NOTHING;

DELETE FROM profiles WHERE user_id IN (
  '00000000-0000-0000-0000-000000131101',
  '00000000-0000-0000-0000-000000131102',
  '00000000-0000-0000-0000-000000131103');

INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000131103', 'pgtap', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16), 'hex'))
ON CONFLICT DO NOTHING;

INSERT INTO profiles (id, tenant_id, user_id, role, full_name, status) VALUES
  ('00000000-0000-0000-0000-000000131201', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131101', 'resident', 'S1 AR Resident', 'active'),
  ('00000000-0000-0000-0000-000000131202', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131102', 'supervisor', 'S1 AR Supervisor', 'active'),
  ('00000000-0000-0000-0000-000000131203', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131103', 'director', 'S1 AR Director', 'active');

INSERT INTO case_templates (id, tenant_id, specialty, name, fields) VALUES
  ('00000000-0000-0000-0000-000000131301', '00000000-0000-0000-0000-000000131001', 'surgery', 'S1 AR Template', '[]')
ON CONFLICT (id) DO NOTHING;

-- Supervisor+ may insert final-status rows directly (SEC-002).
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000131102","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000131001","user_role":"supervisor"}}',
  true);

INSERT INTO case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified) VALUES
  -- Current month: 1 approved + 1 rejected = 0.5
  ('00000000-0000-0000-0000-000000131401', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131201', '00000000-0000-0000-0000-000000131301', date_trunc('month', CURRENT_DATE)::date, '{}'::jsonb, 'approved', true),
  ('00000000-0000-0000-0000-000000131402', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131201', '00000000-0000-0000-0000-000000131301', date_trunc('month', CURRENT_DATE)::date, '{}'::jsonb, 'rejected', true),
  -- Previous month: only a rejection = real 0
  ('00000000-0000-0000-0000-000000131403', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131201', '00000000-0000-0000-0000-000000131301', (date_trunc('month', CURRENT_DATE) - INTERVAL '1 month')::date, '{}'::jsonb, 'rejected', true),
  -- Two months ago: a pending case only = no decisions
  ('00000000-0000-0000-0000-000000131404', '00000000-0000-0000-0000-000000131001', '00000000-0000-0000-0000-000000131201', '00000000-0000-0000-0000-000000131301', (date_trunc('month', CURRENT_DATE) - INTERVAL '2 months')::date, '{}'::jsonb, 'pending', true);

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims TO '{"sub":"00000000-0000-0000-0000-000000131103","role":"authenticated","app_metadata":{"tenant_id":"00000000-0000-0000-0000-000000131001","user_role":"director"}}';

SELECT is(
  (SELECT (elem->>'rate')::numeric
     FROM jsonb_array_elements(public.get_analytics_data('00000000-0000-0000-0000-000000131001')->'monthly_approval_rate') elem
    WHERE elem->>'month' = to_char(CURRENT_DATE, 'YYYY-MM')),
  0.5::numeric,
  'mixed approved/rejected month returns 0.5'
);
SELECT is(
  (SELECT (elem->>'rate')::numeric
     FROM jsonb_array_elements(public.get_analytics_data('00000000-0000-0000-0000-000000131001')->'monthly_approval_rate') elem
    WHERE elem->>'month' = to_char(date_trunc('month', CURRENT_DATE) - INTERVAL '1 month', 'YYYY-MM')),
  0::numeric,
  'all-rejected month keeps a real 0 rate'
);
SELECT is(
  (SELECT elem->'rate'
     FROM jsonb_array_elements(public.get_analytics_data('00000000-0000-0000-0000-000000131001')->'monthly_approval_rate') elem
    WHERE elem->>'month' = to_char(date_trunc('month', CURRENT_DATE) - INTERVAL '2 months', 'YYYY-MM')),
  'null'::jsonb,
  'month with no decisions returns JSON null rate'
);
SELECT is(
  (SELECT (elem->>'count')::int
     FROM jsonb_array_elements(public.get_analytics_data('00000000-0000-0000-0000-000000131001')->'monthly_volume') elem
    WHERE elem->>'month' = to_char(date_trunc('month', CURRENT_DATE) - INTERVAL '2 months', 'YYYY-MM')),
  1,
  'pending-only month still has its volume bucket'
);
SELECT is(
  jsonb_array_length(public.get_analytics_data('00000000-0000-0000-0000-000000131001')->'monthly_approval_rate'),
  12,
  '12 monthly approval-rate buckets are still returned'
);

RESET ROLE;
SELECT ok(
  NOT has_function_privilege('anon', 'public.get_analytics_data(uuid)', 'execute'),
  'anon still cannot execute get_analytics_data'
);
SELECT ok(
  has_function_privilege('authenticated', 'public.get_analytics_data(uuid)', 'execute'),
  'authenticated can still execute get_analytics_data'
);

ROLLBACK;
