# Production Deploy and Rollback Runbook

Status: **AUTHORITATIVE** for the current production path (Vercel + Supabase Cloud).
Verified against `origin/main` at `1274fff` on 2026-12-16 (UTC); CD live probe updated for
`/api/ready` in S4-L4 (draft PR only). No secrets or application code changed.

> **Owner gate:** No agent merges, pushes to `main`, deploys to production, changes secrets or
> roles, or performs production writes. Production deploy, migrations and rollback decisions
> require Mahmoud's explicit approval. Every step below marked **owner/operator** is a human
> action after that approval; read-only probes are safe to reproduce.

## 1. Production topology (resolved)

The repository contains two deployment designs. Only one runs on `push` to `main` today:

| Layer | Current production path | Evidence |
| --- | --- | --- |
| Web | Vercel production deployment driven by `.github/workflows/cd.yml` `web` job | Verified in `cd.yml`; live probe target is `https://elogbook-web.vercel.app` |
| Database / Auth / Storage | Supabase Cloud project linked by `SUPABASE_PROJECT_REF` in CD | Verified in `cd.yml`; project ref `nuyedxkzaimlzaetbpaw` documented in `docs/operations/environment-inventory.md` |
| Edge Functions | 9 functions in the `cd.yml` `functions` matrix, deployed with `--use-api` | Verified in `cd.yml` |
| Mobile | EAS release chain in `.github/workflows/deploy-mobile.yml` (not part of CD) | Verified in workflow files |
| Self-hosted Compose (Caddy + app + self-hosted Supabase) | **Not the live production deployment**; documented alternate/pilot path | `docker-compose.yml`, `LAUNCH_SCOPE.md`, `docs/upgrade/runbooks/{install,update}.md`; no evidence it serves current production |

**Verified live state (read-only probes at 2026-12-16 01:04 UTC):**

- `GET https://elogbook-web.vercel.app/api/health` → `200` `{"status":"healthy",...}`
- `GET https://elogbook-web.vercel.app/api/ready` → `200` `{"status":"ready","db":"ok","rateLimit":{"mode":"single-instance","redisDegraded":false,...}}`
- `GET https://elogbook-web.vercel.app/login` → `200`

**Domain finding:** `https://elogbook.app` is **not** the running E-Logbook web app. On
2026-12-16 01:04 UTC its responses carried `server: Squarespace`; `/api/ready` returned `405` and
`/api/health` returned Squarespace HTML (`content-type: text/html`). Use
`https://elogbook-web.vercel.app` as the production URL. Whether a custom domain is intended
later is an owner decision and unverified.

**Asserted from program/supervisor records (not re-verified from this repo):**

- Vercel project id `prj_wfSsVg7qWVQkvFGB0Ftmh9ls503K` belongs to `elogbook-web`; legacy Vercel
  projects `elogbook` and `elogbook_fresh` are still connected and have reported failing/ignored
  statuses. Verify the target project before any promote/rollback.
- Production Supabase project is a single project shared by environments
  (`environment-inventory.md`). `deploy-preview.yml` falls back to production Supabase secrets
  when `PREVIEW_SUPABASE_*` are absent; whether those preview secrets are set is unverified, so
  treat previews as possibly using production data.
- GitHub `main` branch protection (required checks/reviews/no direct push) is unverified;
  current protection settings cannot be read with the agent's access. The `production`
  GitHub environment's required reviewers/protection are also unverified.
- Supabase plan, managed backup retention and PITR availability are unverified.

## 2. What CD actually does on `main`

Source: `.github/workflows/cd.yml` at `1274fff` plus S4-L4 draft probe change. Do not assume additional gates.

Triggers: `push` to `main` (ignoring `docs/**`, `*.md`, `.hermes/**`, `specs/**`,
`supabase/tests/**`, `scripts/verify-*.mjs`) and `workflow_dispatch`.
Concurrency: `deploy-${{ github.ref }}`, `cancel-in-progress: true` — a newer push cancels an
in-flight/queued deploy. Wait for CI **and** CD before merging the next change.

1. **`db` job** (`environment: production`): checkout → Supabase CLI 2.109.1 →
   `supabase link --project-ref ${{ secrets.SUPABASE_PROJECT_REF }}` →
   `supabase db push --linked` (no `--include-all`; only unapplied migrations are pushed).
   - **No pre-migration backup step.**
   - **No destructive-migration gate.**
   - **No automatic rollback.**
2. After `db` succeeds, in parallel:
   - **`web` job** (`environment: production`): checkout → pnpm install
     `--frozen-lockfile` → `pnpm build:web` → Vercel `--prod --yes` →
     live probe loop (up to 12 attempts, 10 s apart) against
     `https://elogbook-web.vercel.app`: `/api/health` must be `200`, `/api/ready` must be `200`,
     `/login` must be `200`, `POST /api/setup/deploy-supabase` must be `404`. A non-200
     `/api/ready` fails the `web` job (DB probe or rate limiter degraded).
   - **`functions` job** (`environment: production`): matrix deploys `ai-insights`,
     `ai-quality`, `ai-gap-analysis`, `generate-pdf`, `create-checkout`, `payment-webhook`,
     `create-portal-session`, `list-invoices`, `webads-export` with
     `supabase functions deploy <name> --project-ref ... --use-api`.
     The directories `supabase/functions/sso-callback` and `supabase/functions/scim`
     (and `_shared`) are not in the matrix; whether those two are deployed by another path
     is unverified.

**Important consequences:**

- CD does **not** wait for `.github/workflows/ci.yml` or `gates.yml`; they run independently on
  a `main` push. The release gate is the PR checks plus owner approval before merge.
- If the `web` live probe fails, the Vercel production alias has **already** been updated; CD
  only marks the job failed. There is no auto-rollback.
- If `db` fails, `web` and `functions` do not run; production stays on the previous deployment
  while any partially applied migrations remain applied.
- `workflow_dispatch` only proceeds because the jobs require `github.ref == 'refs/heads/main'`;
  run it from `main`.

## 3. Pre-deploy checklist and gates

All items are blocking. Mark each as verified with a link/command output before owner approval.

- [ ] **Owner approval** exists for this exact release (merge to `main` == deploy via CD).
- [ ] **Exact release commit** recorded (`git rev-parse origin/main`); PR checks reviewed:
      typecheck, lint, test, build-web, docker-boot, db-tests, http-matrix, gates, security
      scans. Condition-skipped jobs (`e2e` unless `vars.E2E_ENABLED == 'true'`) are **not**
      passes; state them as skipped.
- [ ] **Migration review:** list new files in `supabase/migrations/`; run
      `node scripts/lint-migrations.mjs`. Check every new filename has a unique timestamp newer
      than the latest applied remote migration. (The 2026-12-15 CD incident was caused by
      older unapplied migrations sorting before an already-applied migration; they were
      renumbered in PR #93, `45c9f86`.) Check `supabase migration list --linked` (owner) or the
      Supabase migration ledger before deploying.
- [ ] **Backup gate status: OPEN / NOT MET (F1).** Verified on main:
      `.github/workflows/backup.yml` runs `scripts/backup-db.sh` via the Supabase pooler, and
      `scripts/backup-db.sh` writes the gzip dump to `BACKUP_DIR` (falling back to
      `/tmp/elogbook-backups` on an unprivileged GitHub runner). `backup.yml` has **no**
      `upload-artifact`, off-site transfer, encryption or integrity/restore step. The dump lives
      on the ephemeral runner and is not recoverable after the job ends. No restore has been
      drilled on main. Consequently:
      - **Destructive migrations and restore-dependent rollbacks are blocked** unless Mahmoud
        explicitly accepts the risk (including data loss since the last recoverable point).
      - Durable encrypted off-host backup + restore drill remain open work (S4 backup/restore
        harness, S2 F1/F2; see `docs/upgrade/runbooks/restore.md` and
        `docs/operations/backup-drill.md`). Supabase dashboard/PITR restore may exist on the
        project plan but is unverified; do not assume it.
- [ ] **Rollback class declared** before deploy (choose one):
      `image-only` (web/functions only), `schema-compatible` (code rollback while new schema
      stays), `forward-fix` (compensating migration), or `restore-based` (blocked while the
      backup gate is open unless explicitly accepted by the owner).
- [ ] **Single-deploy discipline:** previous CD run completed (success or explicitly handled
      failure); no other deploy in flight; no second merge until CI + CD are green.

**Stop / abort before deploy if any of the following is true:** no owner approval; unknown
release commit or ungreen required checks; migration lint error (duplicate version,
unresolvable destructive change) or a migration older than remote ledger; backup gate open
and release needs a destructive migration/restore-based rollback; expected recovery path
cannot be named; secrets/env changes are required without owner approval; target Vercel
project/Supabase ref cannot be confirmed.

## 4. Production deploy procedure (owner/operator only)

1. Confirm the checklist in §3 and record approver, commit SHA, migration list, rollback class.
2. Merge the approved PR to `main` (owner). CD starts automatically; alternatively owner runs
   **Actions → CD → Run workflow** on `main` (`workflow_dispatch`).
3. Watch `db` (`Push DB migrations`). If it fails, **STOP**: do not merge anything else, do not
   rerun blindly; inspect the failing migration/ledger order and notify the owner. `web` and
   `functions` will not run after a `db` failure.
4. Watch `web` (`Deploy Web (Vercel)`) and `functions` (`Deploy Edge Functions`). Both run in
   parallel after `db`.
5. **Post-deploy verification (mandatory; CD now probes `/api/ready`, manual checks still confirm detail):**

   ```bash
   BASE=https://elogbook-web.vercel.app
   curl -fsS "$BASE/api/health"                      # 200, status "healthy"
   curl -fsS "$BASE/api/ready"                       # 200, status "ready", db "ok", rateLimit.redisDegraded false
   curl -s -o /dev/null -w '%{http_code}\n' "$BASE/login"   # 200
   curl -s -o /dev/null -w '%{http_code}\n' -X POST "$BASE/api/setup/deploy-supabase"  # 404
   ```

   Then smoke the clinical workflow (login → case list → create/submit/approve as appropriate)
   and confirm the 9 functions are healthy if the release touched them. Check Vercel runtime
   logs and Sentry (if configured; production DSN/receiver unverified).
6. If any post-deploy probe returns an unexpected status (health != 200, ready != 200, login
   != 200, setup != 404) or user-impacting errors appear: treat as failed deploy and execute §5.
   Do not wait for CD's probe loop to finish before starting rollback triage.

**Remaining follow-up:** add a pre-migration backup gate/destructive-change check to `cd.yml`
(tracked as a workflow change requiring owner approval). `/api/ready` is in the CD live probe
as of S4-L4.

## 5. Rollback procedures

Decision owner: Mahmoud (or a release owner explicitly delegated by Mahmoud). There is **no
named on-call rotation** and **no automated rollback**.

### 5.1 Web rollback (Vercel)

Verify the target project is the production web project (`elogbook-web`, project id from
`environment-inventory.md`); do not touch legacy projects `elogbook`/`elogbook_fresh`.

**Option A — Vercel dashboard (recommended):** Project → Deployments → select the last
known-good **Production** deployment from before the bad release → **Promote to Production**
(or use Instant Rollback). Confirm the production alias now points at that deployment.

**Option B — Vercel CLI** (syntax checked against Vercel CLI docs `vercel rollback` and
`vercel promote`, fetched 2026-12-16; authenticate with `VERCEL_TOKEN` from the secret store,
never commit or print it):

```bash
# Roll back to the previous production deployment
vercel rollback --token="$VERCEL_TOKEN"
vercel rollback status --token="$VERCEL_TOKEN"

# Or promote a specific known-good production deployment (id/url)
vercel promote <deployment-id-or-url> --token="$VERCEL_TOKEN"
vercel promote status --token="$VERCEL_TOKEN"
```

Note from Vercel docs: on the Hobby plan `vercel rollback` only supports the **previous**
production deployment; rolling back further requires Pro. `vercel promote` with a specific
deployment is the per-deployment path.

**Option C — revert commit on `main`:** `git revert <bad-sha>` and push to `main` (owner)
triggers CD again. This is slower than promoting a deployment and re-runs `db` push and edge
function deploys, so prefer Options A/B for fast recovery unless the fix is also in git.

After any web rollback, re-run the §4 step 5 probes (`/api/health`, `/api/ready`, `/login`,
setup-404) and the workflow smoke. Do not declare recovered on `/api/health` alone.

### 5.2 Edge function rollback

No automated rollback. From a checkout of the previous known-good commit, owner redeploys the
affected functions from the CD matrix with
`supabase functions deploy <name> --project-ref $SUPABASE_PROJECT_REF --use-api`
(the 9 names are listed in §2). `sso-callback` and `scim` are not deployed by CD; confirm their
state separately if the release touched them. Verify function behavior and `/api/ready` after.

### 5.3 Database rollback and migrations

- **Reverting git/code does not undo migrations already applied by CD.** `supabase db push
  --linked` records applied migrations; reverting a commit does not reverse SQL, and rewriting
  or renaming an already-applied migration is prohibited (`migration-policy.md`).
- **`supabase/rollbacks/` does not exist on main** (verified 2026-12-16). The requirement in
  `docs/operations/migration-policy.md` for a rollback SQL script per destructive migration
  is therefore unmet; do not follow any instruction to run SQL from that directory.
- **Default: forward-fix.** Author a new migration with a newer timestamp that compensates for
  the bad change or restores compatibility, review it under the same migration policy and
  owner approval, and let CD apply it. Keep old application code compatible until the
  compensation is verified.
- **Restore-based rollback** is the only in-place recovery when a destructive schema/data
  change cannot be forward-fixed. Procedure pointer: `docs/upgrade/runbooks/restore.md`
  (fence writers first, restore to isolated target for rehearsal or live target in
  maintenance, re-apply operator/tenant suspensions and revocations, verify readiness/login/
  isolation/audit tail, record RTO). On main this is **blocked in practice**: F1 backup is
  ephemeral, no restore has been drilled, PITR is unverified, and the 4 h RTO / 24 h RPO in
  `docs/backup-strategy.md` are targets, not measured values. Mahmoud must explicitly accept
  data loss before a live restore.
- **Compatibility is per release:** old web/function code running against a migrated schema
  has not been regression-tested for every migration (for example recent migrations
  `20261215020000_e2_invite_expiry.sql`, annotated `destructive: yes`, and the non-destructive
  `20261215030000_core_approval_resolution.sql` and
  `20261215040000_core_tenant_active_guard.sql`). Verify both app behavior and DB state after a
  partial rollback; do not assume rollback is safe merely because the code reverted.

### 5.4 Self-hosted Compose path (not current production)

If an installation is running the self-hosted Compose topology, use the rollback classes in
`docs/upgrade/runbooks/update.md`: image-only / schema-compatible = switch/redeploy the
previous qualified image and drain; restore-based = fence writers, restore verified pre-update
backup, verify readiness. Do not apply these steps to the Vercel production path.

### 5.5 Post-rollback checklist

- [ ] `/api/health` 200, `/api/ready` 200, `/login` 200, setup-route 404 verified.
- [ ] Workflow smoke passes; error rate/logs return to baseline.
- [ ] DB migration ledger and schema state recorded; forward-fix/restore decision documented.
- [ ] Affected users notified if SLO/downtime exceeded (see `docs/operations/slo-framework.md`).
- [ ] Incident record + postmortem opened (`docs/operations/incident-runbooks.md`).

## 6. Health and observability verification

### 6.1 Probe contracts (verified from route code and Gate C)

| Endpoint | Semantics | Behavior |
| --- | --- | --- |
| `/api/health` | Liveness only, zero I/O, no Supabase/Redis imports | Always `200 {"status":"healthy",...}` while process is up; used by Compose healthcheck and CD probe |
| `/api/ready` | Readiness: service-role ping of `tenants` (timeout `READINESS_DB_TIMEOUT_MS`, default 5000 ms) + `rateLimiterHealth()` | `200 {"status":"ready","db":"ok",...}` when DB reachable and limiter not degraded; `503` `unready`/`degraded` otherwise; never exposes connection details |

Both paths are exempt from rate limiting and from web maintenance/read-only mode (Gate C
asserts proxy exemptions; maintenance runbook lists them). `node scripts/verify-boot.mjs`
(Gate C) validates the routes, middleware convention and source-level boot contract.

**Current consumers (verified):**

- CD `web` job probes `/api/health`, `/login`, and `POST /api/setup/deploy-supabase`; it does
  **not** probe `/api/ready`.
- `docker-compose.yml` healthcheck polls `/api/health` only (not current production path).
- No uptime monitor/synthetic probe configuration exists in the repository, and no traffic
  gating consumes `/api/ready` on Vercel. Manual post-deploy checks in §4 are the only
  `/api/ready` gate today.

### 6.2 Alert routing, on-call and status page — checklist and gaps

**Honest status on main: NOT MET.** The repository contains SLO targets
(`docs/operations/slo-framework.md`) and generic incident steps, but no alert-routing
configuration, no PagerDuty/email/webhook alert rules, no synthetic uptime monitor, no status
page, and no named on-call roster or paging escalation. Sentry is opt-in via DSN
(`next.config.mjs` / `sentry.*.config.ts`); whether production has a DSN, alert rules and a
human receiver is **unverified**. PostHog is optional and unverified. GitHub Actions failure
notifications are default repository settings (unverified) and have no defined owner.

Checklist to close E7 (assign an owner and test each channel before claiming met):

- [ ] Primary alert channel to a human for `/api/health` and `/api/ready` failures (external
      uptime/synthetic monitor or equivalent), with receiver and escalation path named.
- [ ] Failed CD job alert (db/web/functions) and failed daily backup job alert routed to the
      same owner; verify a test notification arrives.
- [ ] Alert for auth anomalies, 5xx/error spikes, slow queries and job failures (Sentry /
      logs / provider analytics) with thresholds from `slo-framework.md`.
- [ ] Named on-call/owner roster and backup owner; response expectations; rollback decision
      authority (currently Mahmoud).
- [ ] Status page or user-communication mechanism (provider page + banner/status page);
      currently only the in-app web maintenance/read-only mode exists
      (`docs/operations/web-maintenance.md`) — it is not a public status page.
- [ ] Runbook links from every alert to this document and
      `docs/operations/incident-runbooks.md`.
- [ ] Restore drill recorded (RTO/RPO measured) and backup restore procedure tested.

## 7. Open gaps and next input

- **F1 high:** backup is written to ephemeral runner only; no off-host encrypted copy, no
  restore drill, PITR unverified. Blocks destructive migrations and restore-based rollback.
- **CD gaps:** no pre-migration backup gate, no destructive-change gate, no `/api/ready` probe,
  no auto-rollback, no automatic cancel protection against rapid sequential merges.
- **No `supabase/rollbacks/`:** migration-policy requirement unmet; no tested rollback scripts.
- **Observability gaps:** alert routing, on-call, status page, synthetic checks and Sentry
  receiver unverified/missing. E7 exit criteria not met.
- **Unverified access/settings:** branch protection, `production` environment reviewers,
  preview Supabase secret availability, Supabase plan/PITR, edge functions `sso-callback`/
  `scim` deployment path, legacy Vercel project disposition.

Next inputs: durable backup + restore drill harness (S4 recon item L2 / S2 F1), CD workflow
hardening PR (owner-approved edits to add `/api/ready` probe and backup/destructive gate), and
observability wiring decision (monitoring provider, on-call owner, status page).
