-- 20261201000000_e1_sync_and_stats_lockdown.sql
--
-- E1 Loop 3 — minimal lockdown for two release-blocking authorization gaps.
--
-- 1. sync_pull_changes is SECURITY DEFINER and filters only by tenant, while
--    case_entries RLS restricts residents to their own rows. Any authenticated
--    user can therefore pull every tenant row (cases, comments, evaluations,
--    milestones, shifts, rotations, goals). There is no consumer in the repo
--    or the shipped app (mobile sync is push-only), and service_role cannot
--    call it without a forged JWT claim because the body requires auth.uid().
--    Remove the dormant tenant-wide function entirely; if pull is ever needed,
--    add a new person-scoped function under a new name.
--
-- 2. The 4-arg get_case_stats overload was created in 00003_triggers.sql.
--    Migration 00012 created a safe 3-arg replacement but never dropped the
--    4-arg signature, so the unsafe overload survived in production and
--    accepts any caller-supplied tenant. It has no callers and no pg_depend
--    dependencies (checked against the live project), so drop it outright.
--    No CASCADE.
--
-- destructive: yes for two unused functions; no table or row is removed.

REVOKE ALL ON FUNCTION public.sync_pull_changes(TEXT, UUID, TIMESTAMPTZ, INT)
  FROM PUBLIC, anon, authenticated;

-- No pg_depend dependency was found on the live project; no CASCADE.
DROP FUNCTION IF EXISTS public.sync_pull_changes(TEXT, UUID, TIMESTAMPTZ, INT);

-- The overload must be gone from a fresh replay too, not only from the live
-- project. Its absence is asserted by p2_25_case_stats_4arg_drift.sql.
DROP FUNCTION IF EXISTS public.get_case_stats(UUID, UUID, DATE, DATE);
