-- E1-L2/H2: the unsafe 4-arg get_case_stats overload must be gone.
-- History: 00003_triggers.sql created this 4-arg signature; 00012 created a
-- 3-arg replacement but never dropped the overload, so it survived in prod.
BEGIN;
SELECT plan(1);
SELECT is(
  to_regprocedure('public.get_case_stats(uuid,uuid,date,date)'),
  NULL::regprocedure,
  'unsafe caller-tenant 4-arg get_case_stats overload is removed'
);
ROLLBACK;
