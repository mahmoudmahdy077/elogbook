# Environment Inventory

## Systems and Owners

| System | Owner | Purpose | Notes |
|--------|-------|---------|-------|
| GitHub | @mahmoudmahdy077 | Source control, CI/CD, security scanning | `github.com/mahmoudmahdy077/elogbook` |
| Vercel | @mahmoudmahdy077 | Web hosting, preview deployments | Production project: `prj_wfSsVg7qWVQkvFGB0Ftmh9ls503K` (`elogbook-web`, verified by CD live probe). Legacy projects `elogbook` and `elogbook_fresh` are still connected (asserted from supervisor records); do not target them for rollback. |
| Supabase | @mahmoudmahdy077 | Database, Auth, Storage, Edge Functions | Project: `nuyedxkzaimlzaetbpaw` (single project for all envs, per this inventory; whether preview secrets point elsewhere is unverified). `docs/operations/deploy-rollback-runbook.md` is authoritative for production. |
| EAS (Expo) | @mahmoudmahdy077 | Mobile build/submit service | Project: `1c826a68-2477-4df8-8311-ebeba4b46d9e` |

## Canonical Domains

| Environment | Domain | Notes |
|-------------|--------|-------|
| Production | `https://elogbook-web.vercel.app` | Verified production URL (CD live probe target; `/api/health`, `/api/ready`, `/login` 200 on 2026-12-16). |
| Production (attempted canonical domain) | `elogbook.app` | **Not the app as of 2026-12-16:** served by Squarespace (`/api/ready` 405, HTML responses). Do not use as production health target; custom-domain mapping is not active/unverified. |
| Preview | Vercel-generated `.vercel.app` | Per PR; may fall back to production Supabase credentials when `PREVIEW_SUPABASE_*` are unset (unverified whether set) |
| Local | `http://localhost:3000` | Developer machine |

## Branch Strategy

| Branch | Purpose | Protection |
|--------|---------|------------|
| `main` | Production branch, deployment source (CD runs on push) | **Unverified:** protection/required checks could not be read with agent access; T28 recorded it unprotected on 2026-09-07. Do not assume GitHub enforces the TODO below. |

> **TODO:** Configure GitHub branch protection for `main`:
> - Require pull request before merging
> - Require code owner review for `supabase/**`
> - Require status checks (CI, security scans)
> - Require linear history
> - No direct force push

## Environment Configuration

### Variables by scope

| Scope | Variables | Source |
|-------|-----------|--------|
| Web public (browser) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SENTRY_*`, `NEXT_PUBLIC_POSTHOG_*` | Vercel env vars / `.env.local` |
| Web server-only | `SUPABASE_SERVICE_ROLE_KEY`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `UPSTASH_REDIS_*` | Vercel env vars |
| Mobile public | `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SENTRY_DSN` | EAS secrets / `app.json extra` |
| Edge Functions | Deno-compatible env vars for each function | Supabase CLI / dashboard |
| CI | Deployment tokens, test credentials | GitHub secrets |

> **IMPORTANT:** Actual secret values are stored in the password manager / secret manager, not in this file.

### Required setup steps for each environment

1. Create Supabase project
2. Run `supabase db push` with approved migration plan
3. Configure Vercel project with correct env vars
4. Configure EAS project with remote env profile
5. Set GitHub secrets for CI/CD

## Release Checklist Items

- [ ] Environment variables verified per scope
- [ ] Supabase project linked (`supabase link --project-ref <ref>`)
- [ ] Migration ledger matches committed migrations
- [ ] Vercel deployment from `main` succeeds
- [ ] All CI checks pass (condition-skipped jobs such as `e2e` are not passes)
- [ ] Pre-migration backup gate satisfied or risk explicitly accepted (F1 open: current
      `backup.yml` writes only to the ephemeral runner — see `deploy-rollback-runbook.md`)
- [ ] Service worker does not cache authenticated routes
- [ ] CSP nonce is correctly forwarded
- [ ] Health endpoint (`/api/health`) and readiness endpoint (`/api/ready`) respond without
      exposing internals; `/api/ready` is probed manually post-deploy (CD does not probe it)
- [ ] Sentry and PostHog use reviewed config for environment
