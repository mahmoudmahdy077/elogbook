# Incident Runbooks (P3.4)

> Production deploy/rollback details are authoritative in
> `docs/operations/deploy-rollback-runbook.md` (Vercel + Supabase Cloud via `cd.yml`). Alert
> routing, named on-call and a status page do **not** exist yet; see that runbook §6 for the
> open checklist.

## Security Event

1. Identify affected resources, scope, and data classification
2. Preserve evidence: logs, audit trail, database snapshots
3. Revoke compromised credentials/tokens immediately
4. Notify security officer and data protection officer
5. Contain: disable affected user/tenant/integration
6. Document: timeline, impact, remediation steps
7. Postmortem within 72 hours

## Data Corruption

1. Identify scope: single record, table, or entire database
2. Preserve evidence and fence writes before restoring; restore is an owner decision
3. Restore to a point before corruption only from a verified recoverable backup/PITR point
   (PITR availability is unverified and the CI backup is ephemeral — F1 open; manual procedure
   in `docs/upgrade/runbooks/restore.md`). Do not assume a restore point exists.
4. Verify restored data integrity with row counts and checksums, and re-apply revocations
5. Replay audit log from affected period to identify cause
6. Apply compensating controls to prevent recurrence

## Failed Deployment

1. Confirm the failing release/commit and verify target Vercel project (`elogbook-web`, not
   legacy projects); see `docs/operations/deploy-rollback-runbook.md` §5
2. Revert to the previous known-good Vercel production deployment (`vercel rollback` /
   promote a specific deployment in the dashboard or CLI), or redeploy affected edge functions
   from the previous commit
3. If a database migration was included: reverting code does **not** undo applied migrations.
   `supabase/rollbacks/` does not exist on main; use a forward-fix migration by default, or an
   owner-approved restore from a verified backup (blocked while F1 is open)
4. Verify `/api/health` 200, `/api/ready` 200, `/login` 200, setup-route 404 and workflow smoke
   (CD does not probe `/api/ready` itself)
5. Notify affected users if downtime exceeded SLO (no status page exists yet; use owner-approved
   channel)
6. Create incident ticket and schedule postmortem

## Availability Outage

1. Check Vercel status dashboard and Supabase status page
2. Verify DNS resolution and certificate validity; verify production target is
   `https://elogbook-web.vercel.app` and probe `/api/health` (liveness) and `/api/ready`
   (database + rate limiter readiness; 503 means unready/degraded)
3. Check recent deployments for breaking changes
4. If Vercel/Supabase issue: wait for provider resolution
5. If application issue: rollback deployment per `deploy-rollback-runbook.md` §5
6. If database issue: restore only from a verified recoverable backup/PITR point (PITR
   unverified; backup gate F1 open); failover is not automated

## Vendor Outage (Supabase/Vercel)

1. Confirm on provider status page
2. Switch to read-only mode if available (platform console web maintenance; covers the web
   app only, not direct Supabase/PostgREST or mobile traffic)
3. Extend API timeout/retry windows
4. Keep users informed via owner-approved channel (no public status page exists yet)
5. Document workarounds and limitations

## Mistaken Export

1. Identify affected records and export format
2. Determine if export was received by unauthorized party
3. If PHI involved: follow breach notification protocol
4. Revoke export file signed URLs
5. Audit the export event in audit_logs

## Mobile Sync Duplication

1. Identify duplicate case entries from sync log
2. Soft-delete duplicates, preserving originals
3. Verify no data loss or patient record duplication
4. Sync diagnostic report from device
5. Apply fix in next mobile build
