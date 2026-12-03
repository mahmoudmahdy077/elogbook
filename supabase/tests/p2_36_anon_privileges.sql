-- Loop 21: anon must not hold table DML, anon-callable definer helpers, or
-- default privileges on future objects. The public plan catalogue is the one
-- exception.
BEGIN;
SELECT plan(6);

SELECT is(
  has_table_privilege('anon', 'public.case_entries', 'SELECT'),
  false,
  'anon cannot select case_entries'
);

SELECT is(
  has_table_privilege('anon', 'public.custom_plan_features', 'SELECT'),
  false,
  'anon cannot select custom_plan_features'
);

SELECT is(
  has_table_privilege('anon', 'public.subscription_plans', 'SELECT'),
  false,
  'anon cannot select the plan catalogue either'
);

SELECT is(
  has_function_privilege('anon', 'public.invite_user(text,uuid,text,text)', 'EXECUTE'),
  false,
  'anon cannot execute invite_user'
);

SELECT is(
  has_function_privilege('anon', 'public.tenant_identifiable_allowed(uuid)', 'EXECUTE'),
  false,
  'anon cannot execute the data-mode helper'
);

-- Functional check: a table created after the migration must not inherit anon
-- privileges (the catalog ACL can keep an empty grantee entry after REVOKE).
CREATE TABLE public._p2_36_acl_probe (id INT);
SELECT is(
  has_table_privilege('anon', 'public._p2_36_acl_probe', 'SELECT'),
  false,
  'a table created after the migration does not inherit anon privileges'
);
DROP TABLE public._p2_36_acl_probe;

ROLLBACK;
