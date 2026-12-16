# Deployment Guide

> **E-Logbook Enterprise** — Next.js 16 / pnpm monorepo

This document covers all deployment workflows: local development, preview (PR) deployments, production deployment, and rollback procedures.

> **Authoritative production runbook:** `docs/operations/deploy-rollback-runbook.md` (verified against
> `main` at `36e0fe7`, 2026-12-16). It describes the current production topology (Vercel +
> Supabase Cloud via `.github/workflows/cd.yml`), gates, exact rollback steps and observability
> gaps. Where this guide and that runbook differ, the runbook wins.

---

## Table of Contents

- [1. Local Development Setup](#1-local-development-setup)
- [2. Preview Deployments (PR Staging)](#2-preview-deployments-pr-staging)
- [3. Production Deployment](#3-production-deployment)
- [4. Rollback Procedure](#4-rollback-procedure)
- [5. Environment Variables](#5-environment-variables)
- [6. Troubleshooting](#6-troubleshooting)

---

## 1. Local Development Setup

### Prerequisites

| Tool | Version | Notes |
|------|---------|-------|
| Node.js | >=20.11.0 | Use [nvm](https://github.com/nvm-sh/nvm) to manage versions |
| pnpm | >=9.0.0 <10 | Install: `npm install -g pnpm` or `corepack enable` |
| Supabase CLI | Latest | `brew install supabase/tap/supabase` (macOS) |
| Docker | Latest | Required for Supabase local dev |

### Setup Steps

```bash
# 1. Clone the repository
git clone git@github.com:<org>/elogbook.git
cd elogbook

# 2. Install dependencies
pnpm install

# 3. Copy environment file
cp .env.example .env
# Edit .env with your local Supabase credentials

# 4. Start Supabase locally
supabase start

# 5. Run database migrations
supabase db push

# 6. Start the web dev server
pnpm dev:web
# Opens at http://localhost:3000

# 7. (Optional) Start mobile
pnpm dev:mobile
```

### Available Scripts

| Script | Description |
|--------|-------------|
| `pnpm dev:web` | Start Next.js dev server |
| `pnpm dev:mobile` | Start Expo mobile app |
| `pnpm build:web` | Production build (web) |
| `pnpm test` | Run unit/integration tests |
| `pnpm test:e2e` | Run Playwright E2E tests |
| `pnpm test:coverage` | Run tests with coverage |
| `pnpm typecheck` | Type-check all workspaces |
| `pnpm lint:all` | Lint all packages |
| `pnpm analyze` | Build with bundle analyzer |

---

## 2. Preview Deployments (PR Staging)

Each pull request automatically gets a **preview deployment** on Vercel.

### How It Works

1. A PR is opened (or new commits are pushed)
2. GitHub Actions triggers the **Deploy Preview** workflow (`.github/workflows/deploy-preview.yml`)
3. The workflow runs:
   - **Type-check** (`pnpm -r typecheck`)
   - **Unit tests** (`pnpm test`)
   - **Deploy** to Vercel preview environment
4. A comment is posted on the PR with the preview URL

### Preview Workflow

```yaml
# .github/workflows/deploy-preview.yml — simplified flow:
on:
  pull_request:
    types: [opened, synchronize, reopened]

jobs:
  typecheck → test → deploy-preview
```

### Preview URLs

- Format: `https://<project>-git-<branch>-<org>.vercel.app`
- Auto-updated on every push (new commit → new deployment)
- Old comments are cleaned up; only the latest URL remains

### Preview Environment

Preview deployments use `PREVIEW_SUPABASE_*` when those GitHub secrets are set, but
`.github/workflows/deploy-preview.yml` falls back to the **production** Supabase URL and anon
key (`NEXT_PUBLIC_SUPABASE_*`) when they are absent. `docs/operations/environment-inventory.md`
documents a single Supabase project for all environments, and whether dedicated preview
secrets/project exist is unverified. **Do not assume previews are isolated from production
data.** Treat preview builds as potentially pointing at production Supabase and avoid writes.

| Variable | Preview Value |
|----------|---------------|
| `NEXT_PUBLIC_SUPABASE_URL` | `PREVIEW_SUPABASE_URL` if set, otherwise production `NEXT_PUBLIC_SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `PREVIEW_SUPABASE_ANON_KEY` if set, otherwise production `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `NEXT_PUBLIC_SITE_URL` | Auto-set by Vercel (`VERCEL_URL`) |
| `NEXT_PUBLIC_SENTRY_ENV` | `preview` |
| Tracing sample rate | 5% (reduced from production) |

### Required GitHub Secrets

Set these in **Settings → Secrets and variables → Actions**:

| Secret | Description |
|--------|-------------|
| `VERCEL_TOKEN` | Vercel API token (generate from Vercel dashboard) |
| `VERCEL_ORG_ID` | Vercel organization ID |
| `VERCEL_PROJECT_ID` | Vercel project ID |
| `SUPABASE_PROJECT_REF` | Production Supabase project ref (CD `db` / `functions`) |
| `SUPABASE_ACCESS_TOKEN` | Supabase CLI access token (CD `db` / `functions`) |
| `PREVIEW_SUPABASE_URL` | (Optional) Separate preview/staging Supabase project URL |
| `PREVIEW_SUPABASE_ANON_KEY` | (Optional) Separate preview/staging Supabase anon key |

> **Note:** If `PREVIEW_SUPABASE_URL` / `PREVIEW_SUPABASE_ANON_KEY` are not set, preview
> deployments fall back to the production Supabase project secrets. Verify which secrets are
> installed before treating preview as staging; the presence of these secrets is unverified.

### Manual Preview Trigger

You can also trigger a preview deployment from the Actions tab:

1. Go to **Actions → Deploy Preview (PR)**
2. Click **Run workflow**
3. Select the branch
4. Click **Run workflow**

---

## 3. Production Deployment

Production deployments are **automatically triggered** on pushes to the `main` branch. The
current production topology is Vercel (web) + Supabase Cloud (database/auth/storage and 9 edge
functions) via `.github/workflows/cd.yml`; the self-hosted Compose files in this repo are an
alternate path, not the live production deployment. See
`docs/operations/deploy-rollback-runbook.md` for the authoritative procedure, gates and
evidence. Owner approval is required before any merge/deploy (agents never merge or deploy).

### Automatic Deployment (CI/CD)

```yaml
# .github/workflows/cd.yml
on:
  push:
    branches: [main]
    paths-ignore: ['docs/**', '*.md', '.hermes/**', 'specs/**', 'supabase/tests/**', 'scripts/verify-*.mjs']
  workflow_dispatch:  # manual trigger available (run from main)
```

**Pipeline jobs (cd.yml on `main`):**
1. **`db`** (`environment: production`) — `supabase link --project-ref $SUPABASE_PROJECT_REF`,
   then `supabase db push --linked` (only unapplied migrations; `--include-all` is removed).
   There is **no pre-migration backup step** and no destructive-change gate.
2. After `db` succeeds, in parallel:
   - **`web`** (`environment: production`) — `pnpm install --frozen-lockfile` →
     `pnpm build:web` → Vercel `--prod --yes` → live probe loop (12 attempts, 10 s apart)
     against `https://elogbook-web.vercel.app`: `/api/health` 200, `/login` 200,
     `POST /api/setup/deploy-supabase` 404. **CD does not probe `/api/ready`**; probe it
     manually after deployment.
   - **`functions`** (`environment: production`) — deploys the 9-function matrix with
     `supabase functions deploy <name> --project-ref ... --use-api`.

`ci.yml` and `gates.yml` run independently on pushes/PRs; CD does **not** wait for them.
The release gate is PR checks plus owner approval before merge. Concurrency is
`deploy-${{ github.ref }}` with `cancel-in-progress: true`: wait for CI and CD before merging
the next change. There is no auto-rollback; if the web live probe fails, the production alias
has already been updated.

The verified production URL is **https://elogbook-web.vercel.app**. `https://elogbook.app` is
currently served by Squarespace (`server: Squarespace`, `/api/ready` 405, checked 2026-12-16),
not by this application.

### Manual Production Deploy

```bash
# Option 1: Via GitHub UI (owner only)
#   Actions → CD → Run workflow → Branch: main

# Option 2: Owner Vercel CLI deploy (only after approval; normally CD handles this)
pnpm add -g vercel
vercel pull --environment=production --token=$VERCEL_TOKEN
pnpm install
vercel build --prod
vercel deploy --prebuilt --prod --token=$VERCEL_TOKEN
```

### Supabase Migrations

Database migrations are applied by CD's `db` job **before** web/functions (`needs: [db]`)
with `supabase db push --linked`. Do not apply migrations manually outside the approved release
process. Check the migration ledger and `node scripts/lint-migrations.mjs` before merge; new
migration timestamps must be newer than the latest applied remote migration.

```bash
# Local review only (never run write commands against production outside approval)
node scripts/lint-migrations.mjs
supabase migration list --linked   # owner, read-only ledger check
```

> **⚠️ Backup gate open (F1):** `.github/workflows/backup.yml` writes the dump only to the
> ephemeral GitHub runner (no off-site upload/encryption), and no restore has been drilled.
> Destructive migrations and restore-dependent rollbacks are blocked unless Mahmoud explicitly
> accepts the risk. Details: `docs/operations/deploy-rollback-runbook.md` and
> `docs/upgrade/runbooks/restore.md`.

---

## 4. Rollback Procedure

The authoritative rollback steps (including exact Vercel CLI/dashboard actions, edge function
redeploy and database policy) are in `docs/operations/deploy-rollback-runbook.md` §5. Summary:

### Rollback Vercel Deployment

#### Option A: Vercel Dashboard (recommended)

1. Open the production project (`elogbook-web`) → **Deployments**
2. Find the last known-good **Production** deployment
3. Click the **⋮** menu → **Promote to Production** (or Instant Rollback)
4. Confirm, then verify `/api/health`, `/api/ready`, `/login` and setup-route 404

#### Option B: Vercel CLI

```bash
# Roll back to the previous production deployment
vercel rollback --token=$VERCEL_TOKEN
vercel rollback status --token=$VERCEL_TOKEN

# Or promote a specific known-good production deployment
vercel promote <deployment-id-or-url> --token=$VERCEL_TOKEN
```

On the Hobby plan `vercel rollback` only supports the previous production deployment; use
`vercel promote` for an earlier specific deployment. Verify the target is `elogbook-web`, not
the legacy `elogbook` / `elogbook_fresh` projects.

#### Option C: Git revert + push

```bash
# Owner action: revert the problematic commit on main and push
git revert <bad-sha>
git push origin main
# CD will deploy the reverted version (db job still runs first; slower than Option A/B)
```

### Database Rollback

Reverting code does **not** undo migrations already applied by CD. `supabase/rollbacks/` does
not exist on main despite the migration-policy requirement, so there are no ready rollback
scripts. Recovery options:

1. **Forward-fix (default):** add a new migration with a newer timestamp that compensates for
   the change, review it and deploy through CD with owner approval.
2. **Restore-based (blocked while backup gate F1 is open):** only with a verified recoverable
   backup/PITR point and owner acceptance of data loss; follow
   `docs/upgrade/runbooks/restore.md` (fence writers first). No restore has been drilled;
   Supabase PITR availability is unverified.

> **⚠️ Important:** Do not claim rollback is verified until `/api/ready` is 200, login and
> workflow smoke pass, and schema/code compatibility has been checked. Back up production with
> a recoverable off-host copy (open work) before applying destructive migrations.

### Rollback Checklist

- [ ] Identify the problematic deployment (git log / Vercel dashboard) and verify target project
- [ ] Revert Vercel to previous known-good deployment (or promote specific deployment)
- [ ] Redeploy affected edge functions from the previous commit
- [ ] If DB changes were involved, choose forward-fix or (owner-approved) restore; never assume
      applied migrations reverted
- [ ] Verify `/api/health` 200, `/api/ready` 200, `/login` 200, setup-404 and workflow smoke
- [ ] Notify the owner/affected users (no status page or on-call rotation exists yet)
- [ ] Post-mortem: what went wrong and how to prevent it

---

## 5. Environment Variables

### File Reference

| File | Purpose |
|------|---------|
| `.env.example` | Template — copy to `.env` for local dev |
| `.env.preview` | Template — preview/staging env values |
| `.env` | Local development (gitignored) |
| `vercel.json` | Vercel project config (framework, headers, rewrites) |

### CI/CD Secrets

| Secret | Used By | Description |
|--------|---------|-------------|
| `VERCEL_TOKEN` | cd, deploy-preview | Vercel API auth |
| `VERCEL_ORG_ID` | cd, deploy-preview | Vercel org |
| `VERCEL_PROJECT_ID` | cd, deploy-preview | Vercel project |
| `SUPABASE_PROJECT_REF` | cd (`db`, `functions`), backup | Production Supabase project ref |
| `SUPABASE_ACCESS_TOKEN` | cd (`db`, `functions`), backup | Supabase CLI/Management API token |
| `SUPABASE_DB_URL`, `SUPABASE_DB_PASSWORD` | backup | Backup connection (ephemeral runner output only) |
| `PREVIEW_SUPABASE_URL` | deploy-preview (optional) | Preview Supabase URL; falls back to production secret |
| `PREVIEW_SUPABASE_ANON_KEY` | deploy-preview (optional) | Preview Supabase anon key; falls back to production secret |

Runtime web env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, Sentry/PostHog/Upstash keys) are configured in **Vercel Project
Settings → Environment Variables**, not passed by `cd.yml` (verified in `cd.yml`).

### Vercel Environment Variables

Set these in **Vercel Dashboard → Project → Settings → Environment Variables**:

| Variable | Environments | Source |
|----------|-------------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | Production, Preview, Development | Supabase dashboard |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Production, Preview, Development | Supabase dashboard |
| `SUPABASE_SERVICE_ROLE_KEY` | Production only | Supabase dashboard |
| `NEXT_PUBLIC_SENTRY_DSN` | Production, Preview, Development | Sentry dashboard |
| `SENTRY_AUTH_TOKEN` | Production | Sentry dashboard |
| `NEXT_PUBLIC_POSTHOG_KEY` | Production | PostHog dashboard |

---

## 6. Troubleshooting

### Build Failures

| Symptom | Likely Cause | Fix |
|---------|-------------|-----|
| `Module not found` | Missing dependency | `pnpm install` |
| `TypeError: Cannot read properties of undefined` | Missing env var | Check `.env` or GitHub secrets |
| `Build failed with code 1` | TS error | Run `pnpm typecheck` locally |
| `Error: ENOENT: no such file or directory` | Monorepo filter issue | Use `pnpm --filter @elogbook/web build` |

### Preview URL Not Posted

1. Check the **Deploy Preview** action run for errors
2. Verify `GITHUB_TOKEN` has `pull-requests: write` permission
3. Check the PR's **Checks** tab for deploy status

### Vercel Auth Errors

```bash
# Verify your Vercel token is valid
vercel whoami --token=$VERCEL_TOKEN

# If invalid, generate a new token:
#   Vercel Dashboard → Settings → Tokens → Create
```

### Preview vs Production Differences

- Preview uses reduced Sentry tracing (5% vs 20%)
- Preview may use a different Supabase project
- PostHog analytics are disabled in preview (unless configured)
- Preview instances scale to zero when idle (cold start on first request)

---

## Deployment Architecture

```
┌─────────────────────────────────────────────────────┐
│                   GitHub Repository                   │
│                                                        │
│  main branch           PR branch                       │
│     │                      │                            │
│     ▼                      ▼                            │
│  cd.yml (web job)    deploy-preview.yml                │
│     │                      │                            │
│     ▼                      ▼                            │
│  build:web +          typecheck + test                  │
│  Vercel --prod             │                            │
│  (ci.yml gates              ▼                            │
│   typecheck+test)     Vercel (preview)                  │
│     │                      │                            │
│     ▼                      ▼                            │
│  Production URL       Preview URL + PR comment          │
└─────────────────────────────────────────────────────┘
```

---

> **Last updated:** 2026-12-16 (aligned with `origin/main` `36e0fe7` and
> `docs/operations/deploy-rollback-runbook.md`)
> **Maintainer:** DevOps Team
