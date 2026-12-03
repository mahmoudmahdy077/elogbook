-- E1-L3/H1: the tenant-wide sync_pull_changes function must be absent.
-- There is no consumer; a dormant tenant-wide SECURITY DEFINER body is a latent
-- breach. Reintroduce pull only as a new, person-scoped function.
BEGIN;
SELECT plan(1);
SELECT is(
  to_regprocedure('public.sync_pull_changes(text,uuid,timestamptz,int)'),
  NULL::regprocedure,
  'tenant-wide sync_pull_changes is removed'
);
ROLLBACK;
