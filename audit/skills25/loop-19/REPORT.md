# SKILLS25 loop 19 — CI/CD and supply chain

## Run

- Profile: scoped `standard` pass over `.github/workflows`, the secrets they receive, and the
  supply-chain inputs they consume (actions, container images, lockfile, toolchains, artifacts).
  Source ref `9bba599` (PR #66 head), branch `skills25-loop19-ci-supply-chain`.
- Execution boundary: source review plus a new static gate (`scripts/verify-ci-hardening.mjs`) run
  against the base and the head. No workflow was dispatched, no credential used, no external service
  contacted.
- Prior runs: loops 1–17 audited application surfaces; this is the first CI/supply-chain pass. No
  prior ledger existed, so nothing was carried. Loop 17's F4 is out of scope.
- **Coverage: 22 units — 13 covered, 9 candidate (findings), 0 blocked, 0 deferred, 0 out of scope.**
  Both validators pass:

```
PASS: 22 coverage units valid
PASS: 10 findings valid
```

## Posture

The workflow set is unusually careful about fork/PR separation: no `pull_request_target`, the
production mobile build is push/dispatch-only behind a protected environment, and the fork path is
secret-free. The gaps were supply-chain integrity rather than access control: mutable action tags,
mutable scanner and base images, an unpinned SBOM generator in a write-token release job, a
non-frozen PR install, an interpolated DAST URL, and a floating Deno runtime. All seven are fixed in
this PR; the new Gate K makes the invariants machine-checked.

## Confirmed findings

| Severity | Finding | Boundary | Outcome |
|---|---|---|---|
| medium | F1 mutable action tags (85 references) | Action resolution | Fixed: every action pinned to a 40-hex SHA |
| medium | F2 SBOM job ran latest `cyclonedx-npm` with `contents: write` | Release build input | Fixed: 7.0.1 pinned, install frozen |
| medium | F4 DAST interpolated target URLs into `run:` | Script injection | Fixed: values passed through `env` |
| low | F3 PR preview installed without the lockfile | Dependency integrity | Fixed: `--frozen-lockfile` in all three jobs |
| low | F5 mutable Semgrep `:latest` and ZAP `:stable` images | Scanner supply chain | Fixed: digest pins |
| low | F6 Deno CLI floated on `v2.x` | Toolchain pin | Fixed: 2.9.8 |
| low | F7 mutable `node:22-alpine` base image | Container build input | Fixed: digest on both stages |

### F1 — mutable action tags (medium)

85 `uses:` references resolved moving tags across 12 workflows. `amondnet/vercel-action@v42` receives
`VERCEL_TOKEN` and `GITHUB_TOKEN`; `expo/expo-github-action@v9` receives `EXPO_TOKEN`;
`supabase/setup-cli@v2` receives an access token in env. A retagged release runs its new commit with
those credentials. Fixed by pinning each action to a commit (version kept in a comment); Gate K fails
any future tag reference.

### F2 — SBOM generator fetched at latest with write access (medium)

`sbom.yml` runs on `v*` tags with `contents: write`, installed with `--no-frozen-lockfile`, and ran
`npx --yes @cyclonedx/cyclonedx-npm` without a version. A compromised package release would execute
inside the release job. Fixed: `@cyclonedx/cyclonedx-npm@7.0.1` and a frozen install.

### F4 — DAST target interpolation (medium)

`deployment_status.target_url`, `deployment.payload.web_url` and `inputs.target_url` were written
inside double-quoted assignments in the run script. A value containing a quote and a command
substitution executes on the runner, which holds `security-events: write`. Fixed by exporting the
values under `env:` and reading them quoted; Gate K refuses `github.event`/`inputs` inside `run:`.

### F3 / F5 / F6 / F7

- Three `deploy-preview` jobs used `--no-frozen-lockfile`, so PR CI could test a tree outside the
  committed lockfile. Fixed to `--frozen-lockfile`.
- `returntocorp/semgrep:latest` and `ghcr.io/zaproxy/zaproxy:stable` are now digest-pinned
  (`semgrep:1.187.0@sha256:0c8dfa…`, `zaproxy@sha256:d0fa70…`).
- Deno is pinned to 2.9.8 instead of `v2.x`.
- Both Dockerfile stages use `node:22-alpine@sha256:1314fb…`.

## Needs validation

| Lead | Trace | Unresolved fact | Safe next step |
|---|---|---|---|
| N1 CD token scope | `cd.yml` has no `permissions:`; the Vercel step gets `GITHUB_TOKEN` | The repository's default workflow permission and the action's required scopes | Owner reads Settings → Actions and sets an explicit least-privilege block |
| N2 E2E secrets on PRs | `ci.yml:224` variable gate, `:228` service key in job env, no `environment:` | Whether E2E_* are scoped to a protected environment and who can push branches | Owner checks the e2e environment/secret scope, or moves the job to push/dispatch |

Neither is reported as a vulnerability; both are one configuration fact away from a decision.

## Rejected

- `ci/fork/pull-request-target` — no workflow uses `pull_request_target`; GitHub withholds secrets
  from fork `pull_request` runs; the credential-bearing mobile build is push/dispatch-only and the
  fork-validation job is secret-free.

## Hardening and positive patterns

- The mobile workflow is the model: production environment, push/dispatch guard, provenance bound to
  build IDs and artifact hashes, a separate secret-free fork job, and a repository gate
  (`check-mobile-workflow-safety.mjs`) that enforces it.
- The dependency audit gate counts high *and* critical and documents each exception with its path.
- SARIF is uploaded but never executed; artifacts are logs and reports.
- Hardening (not changed): the production image copies the full `node_modules`, including dev
  dependencies, because Next's file tracing misses packages under pnpm. Recorded as residual: it
  widens the shipped package surface. A safe change needs a production deploy validation, not a
  config edit in this loop.

## Coverage summary

22 units: the 12 workflows, the action-resolution surface, the Dockerfile, the lockfile and
overrides, Dependabot, CODEOWNERS, the secret inventory, toolchain pins, artifact handling, fork
exposure and token scope. 13 covered, 9 candidate, 0 blocked/deferred. No live workflow was run; the
static gate was run on the base (101 failures: 85 unpinned actions, 7 missing permission blocks,
4 non-frozen installs, 1 interpolation, 4 unpinned images) and on the head (OK, 12 workflows,
67 run blocks).
