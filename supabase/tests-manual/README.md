# Manual regression scripts (NOT pgTAP)

These are plain psql scripts from the earlier production-hardening waves. They
assert via `DO $$ ... RAISE EXCEPTION` blocks and are meant to be run manually
against a running local stack:

    supabase db reset
    psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests-manual/p0_6_force_rls.sql

They were moved out of `supabase/tests/` because `supabase db test` (pg_prove)
recurses into that directory and fails on them with "No plan found in TAP
output" — they never were pgTAP tests (see commit d5db4bd, which originally
quarantined them in `tests/legacy/`). CI enumerates the real pgTAP files
explicitly and never runs these.
