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

SELECT is(
  (
    SELECT count(*)::int
    FROM pg_default_acl d
    JOIN pg_roles r ON r.oid = d.defaclrole
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE r.rolname = 'postgres'
      AND d.defaclobjtype IN ('r', 'S')
      AND a.grantee = (SELECT oid FROM pg_roles WHERE rolname = 'anon')
  ),
  0,
  'anon has no default privileges on future tables or sequences'
);

ROLLBACK;
