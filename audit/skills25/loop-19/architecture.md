# SKILLS25 loop 19 — architecture (CI/CD and supply chain)

Source ref: `9bba599` (PR #66 head), branch `skills25-loop19-ci-supply-chain`. Profile: scoped
`standard` pass over the 12 workflows, their triggers, permissions and secrets, and the supply-chain
inputs they consume (actions, images, lockfile, toolchains, artifacts).

## Product and principals

E-Logbook ships a Next.js web app (Vercel), a Supabase database and edge functions, and an Expo
mobile app (EAS). The trust-sensitive principals in CI are: a contributor opening a pull request
(same-repo or fork), the repository maintainer, the GitHub Actions runner, third-party action owners
(actions/*, amondnet, supabase, expo, aquasecurity, softprops, denoland), and the external services
that receive the credentials (Vercel, Supabase, Expo, Stripe). Protected resources: production
deploy credentials (VERCEL_TOKEN, SUPABASE_ACCESS_TOKEN, SUPABASE_DB_*), mobile release credentials
(EXPO_TOKEN), the repository token, release artifacts and the database itself.

## Stack and source-visible deployment paths

- `cd.yml` on a main push: Supabase CLI link/push, `supabase functions deploy`, then `pnpm build:web`
  and `amondnet/vercel-action` with the production environment, followed by a live HTTP check.
- `deploy-mobile.yml`: guarded EAS builds on push/dispatch in the production environment; provenance
  bound to build IDs, commit and artifact hashes. PRs get static gates and a secret-free
  fork-validation job.
- `deploy-preview.yml`: PR typecheck/test, then a Vercel preview and a PR comment.
- `ci.yml`: typecheck, lint, unit tests with a warning gate, build, docker boot, db-tests, HTTP
  matrix, optional E2E, Deno tests.
- Scan/policy workflows: CodeQL, Trivy container scan, Semgrep, ZAP DAST, dependency audit, SBOM,
  and the repository gates.
- `backup.yml`: nightly pg_dump through the Supabase pooler.

## Trust boundaries and strongest controls

1. **Workflow trigger → secrets.** Fork `pull_request` runs receive no repository secrets; the only
   E2E secret-bearing job is variable-gated on PRs (N2). The mobile build is push/dispatch-only with
   a protected environment.
2. **Action resolution.** Every step is a dependency: a tag is a mutable pointer. The base used 85
   tag-pinned references, including actions that receive VERCEL_TOKEN, GITHUB_TOKEN and EXPO_TOKEN
   (F1). The head pins every one to a 40-hex commit.
3. **Script interpolation.** `run:` scripts execute whatever the YAML templated into them; event and
   dispatch input are untrusted. DAST templated target URLs (F4); the head passes them via env.
4. **Dependency integrity.** All installs now use the committed lockfile (F3, F2). The audit gate
   counts high/critical advisories and documents dev-only exceptions.
5. **Build inputs.** Scanner images and the Docker base were tag-pinned (F5, F7); now digest-pinned.
   The Deno CLI floated (F6); now pinned.
6. **Artifacts.** Uploaded files are logs/SARIF/provenance only; no workflow executes a downloaded
   artifact. The mobile job downloads EAS artifact URLs and hashes them.
7. **Token scope.** Eleven workflows now declare `contents: read`; `cd.yml` has no permissions block
   and its token needs are not source-visible (N1).
8. **Review ownership.** CODEOWNERS covers CI, schema, app and infra paths; branch protection itself
   is a repository setting, not in source.

## Prior coverage

Loops 1–17 audited application auth, RLS, storage, mobile, edge functions, webhooks, reporting and
PHI. Their code surfaces are out of scope here; the workflows that deploy them are in scope. No prior
CI/CD ledger exists. The loop-17 F4 (PHI column grants) is explicitly out of scope.

## Companion selection

- `SUPPLY-CHAIN-AND-RELEASE.md` — dependency/build inputs, CI automation, release assets.
- `CLOUD-AND-DEPLOYMENT.md` — secret lifecycle and container image handling.
- `WEB-PROTOCOL-AND-AUTH.md` was considered and excluded: no browser/session boundary is added by
  these workflows beyond GitHub's own.
- `DESKTOP-MOBILE-AND-LOCAL-IPC.md`, `AI-AND-LLM.md`, `MEMORY-SAFETY-AND-BINARY.md` are excluded:
  no local IPC, model surface or native target binary.
