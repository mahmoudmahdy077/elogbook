# E-Logbook Ultimate Production-Ready Upgrade Plan v2

> **Status (2027-01-02, cron):** No implementable work. Queue unchanged: 48/55 (and 46's
> EAS-auth residual) still blocked — `gh auth status` unauthenticated (re-verified this
> cycle), no `eas` CLI/auth, Sentry project external. Synced main to `baf21cc` (swarm PR
> #173: S1-L36 SSO config audit). Pipeline green on merged tree: tsc clean (shared/web/mobile,
> no `.next` purge needed), suites: web 171 files/1283+1 skipped, mobile 62 files/443 — all
> pass. Swarm track (#149–#173) continues; cron stays off the queue until 48/55 premises clear.

> **Status (2027-01-01, cron):** No implementable work. Queue unchanged: 48/55 (and 46's
> EAS-auth residual) still blocked — `gh auth status` unauthenticated (re-run this cycle),
> no `eas` CLI/auth, Sentry project external. Synced main to `90114c6` (swarm PRs #171–#172:
> daily fix + S1-L35 SCIM token audit). Pipeline green on merged tree: tsc clean
> (shared/web/mobile, web after routine `.next` purge), suites: shared 113, web
> 1271+1 skipped, mobile 443 — all pass. eslint 0 errors (2 pre-existing web warnings).
> Swarm track (#149–#172) continues; cron stays off the queue until 48/55 premises clear.

> **Status (2026-12-30, cron):** No new implementable work. Queue unchanged: 48/55 (and 46's
> EAS-auth residual) still blocked — `gh auth status` unauthenticated, no `eas` CLI/auth,
> Sentry project external; re-confirmed on this run. New tip check: pulled PRs #168/#169
> (main at `f544324`); tsc clean (shared/web/mobile after a routine `.next` purge) and
> suites green: web 169 files/1259+1 skipped, mobile 62 files/443. Last eslint check was
> 2026-12-29 (0 errors, 2 pre-existing web warnings). Swarm track (#149–#169) continues.

> **Status (2026-12-29, cron):** Re-verified all remaining blocked premises on the current tree
> (synced to `3ab779c`, +406 commits since the 2026-12-08 sweep). Task 48 STILL BLOCKED:
> `gh auth status` unauthenticated and `GET .../branches/main/protection` → 401 unauth — owner
> decision + credentials outstanding. Task 55 STILL BLOCKED: no Sentry refs in `eas.json`/
> `app.json`, no project created — external step. Task 46 residual (eas env:create for
> EXPO_PUBLIC_SUPABASE_*) STILL BLOCKED: `eas-cli whoami` → Not logged in. Queue state unchanged:
> every implementable task done; only 48/55 (owner/external) remain. Pipeline health on the
> merged tree: tsc clean (shared/web/mobile — web needed a `.next` purge: stale dev-vs-prod
> generated route types gave phantom `"/platform" is not assignable to LayoutRoutes` errors in
> `.next/types/validator.ts`; deleting `apps/web/.next` fixed it, no source change), 1694 tests
> pass (web 168 files/1251+1 skipped, mobile 62 files/443), eslint 0 errors (2 pre-existing web
> warnings), migration lint pass. A parallel swarm track (S1/S5 audit-feature PRs, #149–#167)
> is actively committing to main — pull/ff before queue work to avoid collisions.


> **Status (2026-12-08):** Premise-verification sweep of the 4 remaining unchecked tasks.
> Task 46 RESOLVED in-tree — commit 0326f52 already set `apps/mobile/app.json`
> projectId `c0d8281c-0fae-4a16-b7ba-0b7a4a170bb7` + owner `mahmahdys-team`; checkbox
> flipped with evidence note (residual: live `eas init`/`eas build` validation needs EAS
> auth). Task 50 RESOLVED conservatively — tracked `supabase/config.toml` exists with
> placeholder `project_id = "elogbook"` (no real ref in-tree, Task 45 guarantee intact;
> cd.yml links via `--project-ref` secret); checkbox flipped, placeholder→real-ref swap
> stays an explicit owner decision. Task 48 STILL BLOCKED: owner decision outstanding +
> `gh` CLI unauthenticated in cron env. Task 55 STILL BLOCKED: needs an external Sentry
> project. Queue state: every implementable task done; only 48/55 (owner/external) remain.

> **Status (2026-12-05, commit bd6b8ef):** Security-audit hardening run (Task 67-adjacent,
> finishing an uncommitted in-progress change found in the tree). Added
> `scripts/security-audit.mjs` — a `pnpm audit --prod` gate that fails on any HIGH/CRITICAL
> advisory not on a documented GHSA allowlist (pnpm 9.15 ignores auditConfig GHSA filtering);
> `security:scan` now runs it. Patched prod advisories via overrides: cross-spawn → 7.1.2
> (GHSA-w3gc-668g-rf8f; the fix release is under the 7-day `minimumReleaseAge`, which explicit
> overrides bypass), dompurify 3.5.0, ws 8.23.0/7.5.14. Remaining accepted advisories
> (image-size ×2, zod — Expo build tooling only) documented in pnpm-workspace.yaml.
> Pnpm pitfall verified: 9.15's WARN that `package.json` `pnpm.overrides` is ignored is
> misleading — that field is still the ONLY override home 9.15 honors; moving `overrides:`
> to pnpm-workspace.yaml makes it silently DROP all overrides from the lockfile.
> Also: supabase/tests-legacy → supabase/tests-manual (non-pgTAP psql scripts broke
> `supabase db test` TAP parsing; README documents manual runs), supabase/.branches/ gitignored.
> Verified: tsc clean (shared/web/mobile), eslint clean, audit gate PASS, 1175 tests
> (shared 113 + ops 52 + web 573 + mobile 437). Open tasks unchanged: 46/48/50/55 blocked
> (EAS auth, owner decisions, Sentry project), 67's Docker/browser steps remain blocked.

> **Status (2026-11-24):** Tasks 1–39 done. Tasks 1–18 and 19–33, 35–36 were verified implemented in
> code (checkboxes were stale) during a code-vs-plan sweep; Task 34 (hardcoded colors → tokens) was
> implemented in commit 14ef0ac; Task 37 (a11y label associations, UX2-035) done — 106 labels got
> htmlFor+id, 1 read-only pair → dl/dt/dd; 8 residual labels are legitimate skips (button-group
> ratings, custom components without id prop, group labels). Task 38 (notifications end-to-end,
> APP3-001/APP3-002): schema wiring + approval insert were already in code; this run mounted the
> NotificationBell in Sidebar + MobileNav (layout passes user/tenant ids), added click-through
> navigation to `link` with mark-as-read, and dropUp positioning for the mobile bottom bar.
> Task 39 (audit "PDF" export, EXP4-001): the route accepted `format=pdf` but proxied to a
> `generate-audit-pdf` edge function that never shipped — every PDF request silently returned
> HTML. Fixed honestly (plan option b): endpoint is CSV-only now (dead PDF/HTML branch and
> helpers removed, 400 on any other format), UI cleaned to CSV-only download, openapi.yaml
> updated, tests assert `format=pdf` → 400 and zero external fetches (SEC-003 stronger form).
> Task 41 (CD-002): web deploy job now `needs: [db]` so the Next.js release only goes
> out after migrations apply. Note: Tasks 42–43 also touch cd.yml — the 9-function matrix
> (Task 42) already exists in the file, and `--include-all` on `db push` (Task 43) is still present.
> Task 43 (CD-004): `--include-all` removed from the CD `db push`. Note: the plan text below is
> stale — the workflow uses `supabase db push --linked` with SUPABASE_ACCESS_TOKEN, not `--db-url`;
> the fix honored the plan's goal (only unapplied migrations ship, destructive re-runs impossible).
> Task 44 (VR-001): `apps/web/Dockerfile` standalone output switch was already in place; the real
> build blockers were `.dockerignore` context pollution (nested node_modules/.env copied from the
> host) — fixed and verified with a full local image build + all 3 ci.yml docker-boot gates.
> Task 45 (ENV-001, SEC-001): repo-wide sweep for Supabase creds (JWT *and* `sb_publishable_`
> formats) found `app.json`/`eas.json` already clean (ba9dd4a) and mobile reading creds via
> `process.env` — but `opencode.json` embedded the prod project_ref in the MCP URL and
> `scripts/comprehensive-test.ps1` hardcoded the prod URL + publishable key. Both now env-driven
> (`{env:SUPABASE_PROJECT_REF}` / `SUPABASE_URL` + `SUPABASE_ANON_KEY` with fail-fast), commit
> baf0c81. Remaining manual step (needs EAS auth, cannot run from cron): set
> `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY` via `eas env:create` before the
> next cloud build. Next code-doable task: **Task 56** (2026-12-01 sweep: Tasks 47, 49, 51–54,
> 57–66 verified done — most were actually implemented in 60f8cfd/b5b6dbc-era commits but
> their checkboxes were never flipped; Task 54 re-fixed at 9cd32c6 after a parallel-session merge
> resurrected the dangling `networkSecurityConfig` line, and the contract test now asserts its
> removal. Task 47's DB-ping lives at `/api/ready` (503 on DB failure); `/api/health` stays an
> I/O-free liveness probe by design — do NOT conflate them, see D-6 note in the ready route).
> Remaining open: 48 + 50 need product-owner decisions (48's required PR review would block the
> direct-push-to-main workflow; 50's tracked config.toml would re-leak the project_ref Task 45
> stripped); 55 needs an external Sentry project; 46 needs interactive EAS auth;
> 67 is the final verification phase.)
> Task 56 (MOB2-015, 2026-12-02, commit 6022138): all 11 remaining (tabs)/ screens converted to
> useFocusEffect — analytics, duty-hours, reflections, rotations, milestones, evaluations, profile
> as direct swaps; ai-insights, approvals, case-detail, my-cases split so the data load refires on
> focus while NetInfo/sync subscriptions stay mount-only ([] deps). index/log-case were already
> converted. Verified: tsc clean (shared/web/mobile), mobile eslint clean, 573 web + 437 mobile
> tests pass.

> **Status (2026-11-27, Task 42):** Verified against `supabase/functions/manifest.json` + disk: the
> cd.yml deploy matrix already deploys exactly the 9 spec'd functions (`ai-insights, ai-quality,
> ai-gap-analysis, generate-pdf, create-checkout, payment-webhook, create-portal-session,
> list-invoices, webads-export`) and none of the 3 skip-listed ones (`sso-callback`, `scim`,
> `dispatch-webhook`). All 9 exist as function directories. Verified programmatically (Python set
> diff), not by eyeball. Drift note for later: `create-portal-session` is deployed by the matrix
> but missing from `manifest.json` (manifest lists 11, disk lists 11, sets differ by this one) —
> the plan mandates deploying it, so this task is still per-spec; consider adding it to the
> manifest (jwt_mode: service_role, STRIPE_SECRET_KEY, owner: billing) during a later cleanup run.
> RESOLVED (2026-12-03, commit d82aa94): create-portal-session added to the manifest
> (service_role jwt, STRIPE_SECRET_KEY, owner=billing) — manifest 12 entries, deployed matrix
> fully tracked. Same run: Task 67's Docker-free steps verified green (frozen-lockfile install;
> tsc clean for shared/web/mobile/env; lint:all 0 errors; 573 web + 437 mobile tests pass).
> Task 67's db reset/db test + Playwright steps remain blocked (Docker, browser deps).

> **For agentic workers:** This plan was synthesized from a 7-agent deep audit swarm. Each task is self-contained (2–10 min), written so a small free LLM can vibecode it in one shot. Run the verification command exactly as written. Commit after each task. Tasks are ordered by revenue impact (blockers first).

**Goal:** Get the elogbook SaaS to accept its first paying junior-doctor customer, with a fast 30-second case-logging experience, secure PHI handling, and a deployable CI/CD pipeline.

**Context:** A previous plan (`ANALYSIS_AND_UPGRADE_PLAN.md`) fixed 16 critical blockers (demo accounts, payment-webhook single-tenant, audit-export key leak, FORCE RLS, RLS tests, pricing page, login dark mode, mobile offline disable, env fail-fast, CSP hardening, compliance docs). This plan addresses **everything remaining**.

**Architecture:** pnpm monorepo. Next.js 16 web at `apps/web`. Expo 56 mobile at `apps/mobile`. Supabase Postgres 17 + Deno Edge Functions at `supabase/`. Shared packages at `packages/shared` and `packages/env`. Multi-tenant with role hierarchy `admin → institution_admin → director → supervisor → resident`. Handles PHI (HIPAA/GDPR).

**Primary user:** a tired junior doctor on call at 3am on hospital WiFi. They need to log a procedure in under 30 seconds and trust that the data is safe.

---

## Table of Contents

1. [Phase 1 — Revenue Path (Blockers)](#phase-1--revenue-path-blockers)
2. [Phase 2 — Security Blockers](#phase-2--security-blockers)
3. [Phase 3 — Performance (30-Second Goal)](#phase-3--performance-30-second-goal)
4. [Phase 4 — Web UI/UX & Conversion](#phase-4--web-uiux--conversion)
5. [Phase 5 — DevOps & Deployment](#phase-5--devops--deployment)
6. [Phase 6 — Mobile TestFlight Readiness](#phase-6--mobile-testflight-readiness)
7. [Phase 7 — Test Coverage & CI Gates](#phase-7--test-coverage--ci-gates)
8. [Phase 8 — Final Verification](#phase-8--final-verification)

---

## Phase 1 — Revenue Path (Blockers)

These tasks unblock the ability to accept a paying customer. Do these FIRST.

### Task 1 — Create `/signup` route (the missing conversion path)

**Goal:** Anonymous visitors can sign up. Currently `/signup` 404s despite being linked from landing + pricing pages.

**Files:**
- Create: `apps/web/app/signup/page.tsx`
- Create: `apps/web/app/signup/__tests__/page.test.tsx`

- [x] **Step 1:** Create `apps/web/app/signup/page.tsx` as a server component that:
  - Reads `?plan=` query param
  - Renders email + password form (reuse shared `FormField` from `packages/shared/src/components/FormField.web.tsx`)
  - On submit, calls `supabase.auth.signUp({ email, password, options: { emailRedirectTo: '/auth/callback?next=/onboarding', data: { plan_slug } } })`
  - Shows "Check your email" success state after submit
  - Has a link to `/login` for existing users
  - Uses design tokens (`bg-backdrop`, `text-text-primary`, `panel`, etc.) — NO hardcoded colors
  - Includes a hidden input or query param carrying the `plan` slug

- [x] **Step 2:** Create `apps/web/app/signup/__tests__/page.test.tsx`:
```tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
// Mock supabase server client
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({
    auth: { signUp: vi.fn(async () => ({ data: { user: null }, error: null })) },
  })),
}));
describe('signup page', () => {
  it('renders email and password fields', async () => {
    const { default: SignupPage } = await import('../page');
    render(await SignupPage());
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
  });
  it('renders a link to login', async () => {
    const { default: SignupPage } = await import('../page');
    render(await SignupPage());
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/login');
  });
});
```

- [x] **Step 3:** Run: `pnpm --filter @elogbook/web test -- signup`
- [x] **Step 4:** Run: `pnpm --filter @elogbook/web typecheck`
- [x] **Step 5:** Commit: `git add apps/web/app/signup/ && git commit -m "feat(signup): create /signup route with email+password (UX2-001)"`

---

### Task 2 — Create `/contact` route (enterprise sales path)

**Goal:** Enterprise prospects (SSO/SCIM/BAA inquiries) don't hit a 404.

**Files:**
- Create: `apps/web/app/contact/page.tsx`

- [x] **Step 1:** Create `apps/web/app/contact/page.tsx` — a simple server component with:
  - A heading "Contact Sales"
  - A `mailto:sales@elogbook.app` link
  - A short form (name, email, institution, message) that posts to `/api/contact` (create a stub route that just returns 200 for now)
  - Uses design tokens

- [x] **Step 2:** Commit: `git add apps/web/app/contact/ && git commit -m "feat(contact): create /contact route for enterprise sales (UX2-002)"`

---

### Task 3 — Add platform-default Stripe gateway fallback

**Goal:** Individual Free users can upgrade to Premium. Currently `create-checkout` 400s with "Gateway not configured" because there's no platform-default gateway row.

**Files:**
- Modify: `supabase/functions/create-checkout/index.ts`
- Modify: `supabase/seed.sql` (add a platform gateway row)

- [x] **Step 1:** Read `supabase/functions/create-checkout/index.ts`. Find the `.from('secret_payment_gateway_config').select().eq('tenant_id', tenantId).single()` call.
- [x] **Step 2:** Change the query to fall back to a platform-default row when the per-tenant query returns null:
```ts
let { data: gwConfig, error } = await supabase
  .from('secret_payment_gateway_config')
  .select('id, tenant_id, secret_key, publishable_key, mode, webhook_secret')
  .eq('tenant_id', tenantId)
  .eq('provider', 'stripe')
  .eq('is_active', true)
  .maybeSingle();
// Fallback to platform-default gateway
if (!gwConfig) {
  ({ data: gwConfig, error } = await supabase
    .from('secret_payment_gateway_config')
    .select('id, tenant_id, secret_key, publishable_key, mode, webhook_secret')
    .eq('tenant_id', '00000000-0000-0000-0000-000000000000') // global platform tenant
    .eq('provider', 'stripe')
    .eq('is_active', true)
    .maybeSingle());
}
if (!gwConfig) return new Response(JSON.stringify({ error: 'Gateway not configured' }), { status: 400, headers });
```
- [x] **Step 3:** Add a platform gateway row to `supabase/seed.sql` (or a new migration `00097_platform_gateway.sql`) — but with placeholder values that operators must fill via env vars. Better: have the function read `STRIPE_SECRET_KEY` from Deno env as a final fallback.
- [x] **Step 4:** Commit: `git add supabase/functions/create-checkout/index.ts && git commit -m "fix(checkout): platform-default Stripe gateway fallback (SUB1-001)"`

**Test:** `cd supabase/functions/create-checkout && deno test` (add a test mocking no per-tenant config → assert platform fallback used)

---

### Task 4 — Enforce Free plan 20-case limit + upgrade prompt

**Goal:** Free users hit a wall at case #20 and see an upgrade prompt at case #19.

**Files:**
- Create: `supabase/migrations/00098_case_quota_rpc.sql`
- Modify: `apps/web/app/(authenticated)/[tenant]/cases/new/page.tsx`
- Modify: `apps/web/components/DashboardContent.tsx`

- [x] **Step 1:** Create `supabase/migrations/00098_case_quota_rpc.sql`:
```sql
-- GATE2-001: Enforce Free plan 20-case limit at the DB level
CREATE OR REPLACE FUNCTION public.check_case_quota(p_tenant_id UUID)
RETURNS TABLE(allowed BOOLEAN, current_count BIGINT, max_cases INT, plan_slug TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_plan_id UUID; v_features JSONB;
BEGIN
  SELECT plan_id INTO v_plan_id FROM subscriptions WHERE tenant_id = p_tenant_id AND status = 'active' LIMIT 1;
  SELECT features INTO v_features FROM subscription_plans WHERE id = v_plan_id;
  v_features := COALESCE(v_features, '{"max_cases": 20}'::JSONB);
  RETURN QUERY
  SELECT
    CASE WHEN (v_features->>'max_cases')::INT = 0 THEN TRUE
         ELSE (SELECT COUNT(*) FROM case_entries WHERE tenant_id = p_tenant_id AND deleted_at IS NULL) < (v_features->>'max_cases')::INT
    END,
    (SELECT COUNT(*) FROM case_entries WHERE tenant_id = p_tenant_id AND deleted_at IS NULL),
    (v_features->>'max_cases')::INT,
    (SELECT slug FROM subscription_plans WHERE id = v_plan_id);
END $$;

-- Also add a BEFORE INSERT trigger that blocks over-quota case creation
CREATE OR REPLACE FUNCTION public.enforce_case_quota() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_allowed BOOLEAN; v_max INT;
BEGIN
  SELECT allowed, max_cases INTO v_allowed, v_max FROM public.check_case_quota(NEW.tenant_id);
  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Free plan limit reached (%)%. Upgrade to log more cases.', v_max;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_enforce_case_quota BEFORE INSERT ON public.case_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_case_quota();
```

- [x] **Step 2:** In `apps/web/app/(authenticated)/[tenant]/cases/new/page.tsx`, before rendering the form, call `supabase.rpc('check_case_quota', { p_tenant_id: tenantId })`. If `allowed=false`, render an upgrade card instead of the form.

- [x] **Step 3:** In `apps/web/components/DashboardContent.tsx`, when `caseCount >= 18` and plan is Free, render a CTA card: "You're approaching your free limit — upgrade for unlimited cases."

- [x] **Step 4:** Commit: `git add supabase/migrations/00098_case_quota_rpc.sql apps/web/app apps/web/components/DashboardContent.tsx && git commit -m "feat(billing): enforce Free 20-case limit + upgrade prompt (GATE2-001, GATE2-002)"`

**Test:** pgTAP test seeding 20 approved cases for a Free tenant → INSERT case #21 → assert RAISES EXCEPTION. `supabase db reset && supabase db test`.

---

### Task 5 — Add Stripe Customer Portal for cancel/manage

**Goal:** Users can cancel or manage their subscription (legally required in EU/UK/CA).

**Files:**
- Create: `supabase/functions/create-portal-session/index.ts`
- Modify: `apps/web/app/(authenticated)/[tenant]/billing/page.tsx`

- [x] **Step 1:** Create `supabase/functions/create-portal-session/index.ts` that:
  - Authenticates via `_shared/auth.ts`
  - Reads `return_url` from body
  - Looks up the tenant's `stripe_customer_id` from `subscriptions`
  - Calls `stripe.billingPortal.sessions.create({ customer, return_url })`
  - Returns `{ url: session.url }`
- [x] **Step 2:** In `apps/web/app/(authenticated)/[tenant]/billing/page.tsx`, when subscription is active, add a "Manage subscription" button that calls the edge function and redirects to the returned URL.
- [x] **Step 3:** Commit: `git add supabase/functions/create-portal-session/ apps/web/app/(authenticated)/[tenant]/billing/page.tsx && git commit -m "feat(billing): Stripe Customer Portal for cancel/manage (SUB1-004)"`

---

### Task 6 — Handle missing Stripe webhook events

**Goal:** Webhook handles `subscription.updated`, `invoice.payment_failed`, `subscription.trial_will_end`.

**Files:**
- Modify: `supabase/functions/payment-webhook/index.ts`

- [x] **Step 1:** Read `supabase/functions/payment-webhook/index.ts` switch statement (around line 190).
- [x] **Step 2:** Add cases:
  - `customer.subscription.updated`: upsert subscription with new `plan_id` + `status` from `stripeSub.items.data[0].price` mapped to plan
  - `invoice.payment_failed`: set `subscriptions.status = 'past_due'` where `gateway_subscription_id = stripeSub.id`
  - `customer.subscription.trial_will_end`: log a notification (optional)
- [x] **Step 3:** Commit: `git add supabase/functions/payment-webhook/index.ts && git commit -m "fix(webhook): handle subscription.updated, payment_failed, trial_will_end (SUB1-002)"`

---

### Task 7 — Persist `stripe_customer_id` + populate `payments` table

**Goal:** Invoice history works; `payments` table is populated on `invoice.paid`.

**Files:**
- Modify: `supabase/functions/payment-webhook/index.ts`

- [x] **Step 1:** In `checkout.session.completed` handler, read `session.customer` and write `stripe_customer_id` to the `subscriptions` upsert.
- [x] **Step 2:** In `invoice.paid` handler, after updating `subscriptions`, insert a row into `payments`:
```ts
await supabase.from('payments').insert({
  tenant_id, amount: invoice.amount_paid, currency: invoice.currency,
  gateway_payment_intent_id: invoice.payment_intent, status: 'succeeded',
});
```
- [x] **Step 3:** Commit: `git add supabase/functions/payment-webhook/index.ts && git commit -m "fix(webhook): persist stripe_customer_id + populate payments (SUB1-003, SUB1-005)"`

---

### Task 8 — Add platform-default AI key fallback

**Goal:** Individual Premium's AI feature works out of the box.

**Files:**
- Modify: `supabase/functions/ai-insights/index.ts`
- Modify: `supabase/functions/manifest.json` (add `OPENAI_API_KEY` to required secrets)

- [x] **Step 1:** Read `supabase/functions/ai-insights/index.ts` around line 269 where it queries `secret_ai_config` per tenant.
- [x] **Step 2:** Add a fallback: if no per-tenant config, read `PLATFORM_OPENAI_KEY` from `Deno.env.get('PLATFORM_OPENAI_KEY')`. If present, use it with provider='openai', model='gpt-4o-mini'. Also verify the tenant's plan has `features.ai = true` (plan gating, GATE2-003).
- [x] **Step 3:** Commit: `git add supabase/functions/ai-insights/index.ts supabase/functions/manifest.json && git commit -m "feat(ai): platform-default OpenAI key fallback + plan gating (AI5-001, GATE2-003)"`

---

### Task 9 — Fix institution invite flow (server-side, sets tenant+role)

**Goal:** Institution admins can invite residents/supervisors who land in the right tenant with the right role.

**Files:**
- Create: `apps/web/app/api/[tenant]/admin/invite/route.ts`
- Modify: `apps/web/components/UserManager.tsx`

- [x] **Step 1:** Create `apps/web/app/api/[tenant]/admin/invite/route.ts` that:
  - Verifies caller is `institution_admin` or `admin` for the tenant
  - Uses the service-role client to `auth.admin.createUser({ email, user_metadata: { full_name, specialty, tenant_id, role: inviteRole } })`
  - Inserts a `profiles` row with the tenant_id and role
  - Sends a password setup / magic link email
- [x] **Step 2:** In `apps/web/components/UserManager.tsx`, change `handleInvite` to POST to `/api/[tenant]/admin/invite` instead of calling `supabase.auth.signInWithOtp` directly.
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/admin/invite/ apps/web/components/UserManager.tsx && git commit -m "fix(invite): server-side invite that sets tenant+role (INST10-001)"`

---

### Task 10 — Gate SSO/SCIM/webhooks/AI-config routes behind plan

**Goal:** SSO, SCIM, webhooks, and AI-config are Enterprise-only and return 503 for non-Enterprise.

**Files:**
- Modify: `apps/web/app/api/[tenant]/admin/sso/route.ts`
- Modify: `apps/web/app/api/[tenant]/admin/scim/route.ts`
- Modify: `apps/web/app/api/[tenant]/admin/webhooks/route.ts`
- Modify: `apps/web/app/api/[tenant]/admin/ai-config/route.ts`
- Modify: `apps/web/components/AdminTabPanel.tsx` (remove webhooks + AI-config tabs for v1)

- [x] **Step 1:** In each of the 4 admin route files, add an early check at the top of the handler:
```ts
const { data: sub } = await supabase.from('subscriptions').select('plan_id').eq('tenant_id', profile.tenant_id).single();
const { data: plan } = await supabase.from('subscription_plans').select('features').eq('id', sub.plan_id).single();
if (!(plan.features as Record<string, unknown>).sso) return NextResponse.json({ error: 'Not available on your plan' }, { status: 503 });
```
(Use the appropriate feature key: `sso`, `scim`, `webhooks`, `ai_config`.)
- [x] **Step 2:** In `apps/web/components/AdminTabPanel.tsx`, remove `webhooks` and `ai-config` from the `TABS` array for v1.
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/admin/ apps/web/components/AdminTabPanel.tsx && git commit -m "fix(plan-gating): gate SSO/SCIM/webhooks/ai-config behind Enterprise (HIDE9-001..004)"`

---

## Phase 2 — Security Blockers

### Task 11 — Remove demo credentials banner from production login

**Goal:** Login page doesn't advertise `password123!` in production.

**Files:**
- Modify: `apps/web/app/login/page.tsx` (lines 190-200)

- [x] **Step 1:** Read `apps/web/app/login/page.tsx` around line 189-200 (the demo banner block).
- [x] **Step 2:** Wrap the entire banner in: `{process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SHOW_DEMO_BANNER === 'true' && (<>...</>)}`
- [x] **Step 3:** Commit: `git add apps/web/app/login/page.tsx && git commit -m "fix(login): hide demo credentials banner in production (SEC2-006, UX2-005)"`

---

### Task 12 — Fix `ai-quality` PHI leak (add de-identification guard)

**Goal:** `ai-quality` edge function doesn't send PHI to external AI providers.

**Files:**
- Modify: `supabase/functions/ai-quality/index.ts` (lines 222-240, 279-292)

- [x] **Step 1:** Read `supabase/functions/ai-quality/index.ts`.
- [x] **Step 2:** Add `.eq('is_deidentified', true)` to the case query at line 222.
- [x] **Step 3:** After fetching the case, add a guard: `if (!caseEntry.is_deidentified) return new Response(JSON.stringify({ error: 'Case must be deidentified' }), { status: 403, headers });`
- [x] **Step 4:** In `callAiProvider`, before building `userPrompt`, scan `fieldValues` text for PHI patterns (MRN-like 6+ digit numbers, DOB date patterns) and abort with 403 if found.
- [x] **Step 5:** Commit: `git add supabase/functions/ai-quality/index.ts && git commit -m "fix(ai-quality): add is_deidentified guard + PHI scan (SEC2-004, AI5-002)"`

---

### Task 13 — Fix `ai-gap-analysis` cross-tenant data access

**Goal:** `ai-gap-analysis` uses JWT-derived tenant_id, not body-supplied, and doesn't use service-role key.

**Files:**
- Modify: `supabase/functions/ai-gap-analysis/index.ts`

- [x] **Step 1:** Read `supabase/functions/ai-gap-analysis/index.ts`.
- [x] **Step 2:** Replace the service-role client creation (lines 27-29) with the `_shared/auth.ts` `authenticate()` helper (which uses the user's JWT + anon key so RLS applies).
- [x] **Step 3:** Remove `tenant_id` from the request body destructuring (line 39). Use `tenantId` from `authenticate()`.
- [x] **Step 4:** Replace `select('*')` with explicit column lists (no `field_values`, no `patient_mrn`).
- [x] **Step 5:** Add a role check: caller must be a supervisor+ in the same tenant to view `resident_id`'s data.
- [x] **Step 6:** Commit: `git add supabase/functions/ai-gap-analysis/index.ts && git commit -m "fix(ai-gap-analysis): use JWT tenant_id, drop service role (SEC2-005, AI5-003)"`

---

### Task 14 — Add SSRF protection to `ai-quality` edge function

**Goal:** `ai-quality` blocks private IP ranges and doesn't leak error bodies.

**Files:**
- Modify: `supabase/functions/ai-quality/index.ts`

- [x] **Step 1:** Read `supabase/functions/ai-quality/index.ts`.
- [x] **Step 2:** Import `isValidEndpoint` from `../_shared/auth.ts` (or duplicate the logic from `ai-insights/index.ts:53-90`).
- [x] **Step 3:** Call `isValidEndpoint(endpoint_url)` before fetching for `azure` and `custom` providers. Return 400 if invalid.
- [x] **Step 4:** In the catch block (around line 321), do NOT return `msg` to the caller. Return generic `'AI provider error'` and log `msg` server-side only.
- [x] **Step 5:** Commit: `git add supabase/functions/ai-quality/index.ts && git commit -m "fix(ai-quality): SSRF protection + scrub error messages (SEC2-009)"`

---

### Task 15 — Wire secrets encryption RPCs in admin routes

**Goal:** `ai-config`, `payment-gateway`, `webhooks`, `sso` route handlers use the `store_*` RPCs instead of writing plaintext to encrypted columns.

**Files:**
- Modify: `apps/web/app/api/[tenant]/admin/webhooks/route.ts`
- Modify: `apps/web/app/api/[tenant]/admin/sso/route.ts`

- [x] **Step 1:** In each route, replace direct `.insert()` / `.update()` calls with `adminClient.rpc('store_ai_config', { ... })` / `store_payment_gateway_secret` / `store_tenant_webhook` / `store_sso_config` (the RPCs already exist in migrations 00053, 00074, 00058). NOTE: `store_sso_config` did NOT exist — created in migration 20261120000000_store_sso_config_rpc.sql.
- [x] **Step 2:** Pass the plaintext key/secret as a parameter; the RPC handles `pgp_sym_encrypt`.
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/admin/ && git commit -m "fix(secrets): wire encryption RPCs in admin routes (SEC2-001, SEC2-002, SEC2-003)"` (done: ai-config/payment-gateway previously; webhooks/sso in commit 5718b5a, 2026-11-20)

---

### Task 16 — Enforce MFA AAL2 in middleware + auth callback

**Goal:** Directors/admins must complete MFA verification at session start.

**Files:**
- Modify: `apps/web/lib/supabase/middleware.ts`
- Modify: `apps/web/app/auth/callback/route.ts`

- [x] **Step 1:** In `apps/web/lib/supabase/middleware.ts`, after `getUser()` returns a user, call `supabase.auth.getMfaIdentities()` (or check `session.user.aal`). If the user has verified MFA factors AND the session AAL is not `aal2`, redirect to `/mfa/verify?next=<original-path>`. Apply to `/[tenant]/admin/*` and `/api/[tenant]/admin/*` routes at minimum.
- [x] **Step 2:** In `apps/web/app/auth/callback/route.ts`, after `exchangeCodeForSession`, check if the user's profile role is director/admin and if they have MFA enrolled. If so, redirect to `/mfa/verify` instead of `/dashboard`.
- [x] **Step 3:** Commit: `git add apps/web/lib/supabase/middleware.ts apps/web/app/auth/callback/route.ts && git commit -m "fix(mfa): enforce AAL2 in middleware + callback (SEC2-008, SEC2-010)"`

---

### Task 17 — Add `field_values` PHI scan trigger

**Goal:** DB trigger catches PHI in `field_values` even when `is_deidentified=true`.

**Files:**
- Create: `supabase/migrations/00099_field_values_phi_scan.sql`

- [x] **Step 1:** Create `supabase/migrations/00099_field_values_phi_scan.sql`:
```sql
-- SEC2-007: Catch PHI in field_values even when is_deidentified=true
CREATE OR REPLACE FUNCTION public.scan_field_values_for_phi() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_text TEXT;
BEGIN
  v_text := NEW.field_values::text;
  -- Patterns: 6+ digit numbers (MRN-like), DOB date patterns
  IF NEW.is_deidentified = true AND (
    v_text ~ '\m\d{6,}\m' OR  -- 6+ digit MRN-like
    v_text ~ '\d{4}-\d{2}-\d{2}' OR  -- ISO date
    v_text ~ '\d{2}/\d{2}/\d{4}'  -- slash date
  ) THEN
    RAISE EXCEPTION 'PHI detected in field_values but is_deidentified=true. Refusing insert.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_scan_field_values_phi BEFORE INSERT OR UPDATE ON public.case_entries
  FOR EACH ROW EXECUTE FUNCTION public.scan_field_values_for_phi();
```
- [x] **Step 2:** Commit: `git add supabase/migrations/00099_field_values_phi_scan.sql && git commit -m "fix(security): DB trigger scans field_values for PHI (SEC2-007)"`

**Test:** pgTAP: INSERT with `is_deidentified=true` and `field_values='{"notes":"MRN 123456"}'::jsonb` → assert RAISES EXCEPTION.

---

### Task 18 — Add body size limits + audit logging to admin routes

**Goal:** Admin POST routes reject >64KB bodies and write audit log entries.

**Files:**
- Modify all `apps/web/app/api/[tenant]/admin/*/route.ts` files

- [x] **Step 1:** In each admin POST/PUT handler, add at the top:
```ts
const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });
```
- [x] **Step 2:** After every successful mutation, insert an audit log row:
```ts
await adminClient.from('audit_logs').insert({ tenant_id: profile.tenant_id, user_id: user.id, action: 'sso_config_create', resource_type: 'sso_config', resource_id: newConfig.id, changes: { ...sanitizedChanges } });
```
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/admin/ && git commit -m "harden(admin): body size limits + audit logging (SEC2-012, SEC2-013)"`

---

## Phase 3 — Performance (30-Second Goal)

These tasks fix the slowest paths. The case-creation flow is the #1 priority.

### Task 19 — Fix CaseForm: search + limit templates + RPC for counts

**Goal:** CaseForm loads in <500ms instead of 3-5s.

**Files:**
- Modify: `apps/web/components/CaseForm.tsx` (lines 92-131)
- Modify: `apps/web/components/case-form/TemplateStep.tsx`
- Create: `supabase/migrations/00100_template_usage_rpc.sql`

- [x] **Step 1:** Create `supabase/migrations/00100_template_usage_rpc.sql`:
```sql
CREATE OR REPLACE FUNCTION public.get_template_usage_counts(p_tenant_id UUID, p_resident_id UUID)
RETURNS TABLE(template_id UUID, personal_count BIGINT, tenant_count BIGINT)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT ct.id, COUNT(ce) FILTER (WHERE ce.resident_id = p_resident_id), COUNT(ce)
  FROM case_templates ct
  LEFT JOIN case_entries ce ON ce.template_id = ct.id AND ce.deleted_at IS NULL
  WHERE ct.tenant_id IN (p_tenant_id, '00000000-0000-0000-0000-000000000000')
  GROUP BY ct.id;
$$;
```
- [x] **Step 2:** In `CaseForm.tsx`, replace the 4 parallel queries (lines 92-131) with:
  - `supabase.rpc('get_template_usage_counts', { p_tenant_id, p_resident_id })` for counts
  - `supabase.from('case_templates').select('id, name, specialty').ilike('name', `%${q}%`).limit(30)` for templates (with search + limit)
- [x] **Step 3:** In `TemplateStep.tsx`, add a search input at the top that updates `q` state on debounce (200ms). Re-query when `q` changes.
- [x] **Step 4:** Commit: `git add supabase/migrations/00100_template_usage_rpc.sql apps/web/components/CaseForm.tsx apps/web/components/case-form/TemplateStep.tsx && git commit -m "perf(case-form): search+limit templates + RPC counts (PERF2-001, PERF2-002)"`

**Test:** Vitest mocking Supabase to return 100 templates, render `<TemplateStep>`, type "append", assert only matching templates render and `.limit(30)` was called.

---

### Task 20 — Fix load-all-then-count anti-patterns (5 pages)

**Goal:** Admin, compliance, analytics, dashboard, reports pages use SQL aggregation instead of loading all rows.

**Files:**
- Modify: `apps/web/app/(authenticated)/[tenant]/admin/page.tsx`
- Modify: `apps/web/app/(authenticated)/[tenant]/compliance/page.tsx`
- Modify: `apps/web/app/(authenticated)/[tenant]/analytics/page.tsx`
- Modify: `apps/web/app/(authenticated)/[tenant]/dashboard/page.tsx`
- Modify: `apps/web/app/(authenticated)/[tenant]/reports/page.tsx`

- [x] **Step 1:** In each file, replace `.select('status').eq(...)` followed by `.filter(...).length` with `head: true` count queries:
```ts
const [{ count: total }, { count: pending }] = await Promise.all([
  supabase.from('case_entries').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
  supabase.from('case_entries').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('status', 'pending'),
]);
```
- [x] **Step 2:** For the compliance page audit aggregation, use the existing `get_case_stats` RPC (migration `00003_triggers.sql:185`) or add a `get_audit_summary` RPC.
- [x] **Step 3:** Commit: `git add apps/web/app/ && git commit -m "perf: replace load-all-then-count with SQL aggregation (PERF2-003..007)"`

---

### Task 21 — Fix export-pdf unbounded query

**Goal:** PDF export doesn't load ALL approved case IDs.

**Files:**
- Modify: `apps/web/app/api/[tenant]/export-pdf/route.ts`

- [x] **Step 1:** Read `apps/web/app/api/[tenant]/export-pdf/route.ts` line 39-45.
- [x] **Step 2:** Add `.limit(100)` to the query (matching the edge function's `MAX_CASE_IDS`).
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/export-pdf/route.ts && git commit -m "perf(export-pdf): limit to 100 cases (PERF2-008)"`

---

### Task 22 — Fix `recalc_goal_progress` trigger (N+1 → set-based)

**Goal:** Case insert doesn't do 10 COUNT(*) per goal.

**Files:**
- Create: `supabase/migrations/00101_set_based_goal_recalc.sql`

- [x] **Step 1:** Create `supabase/migrations/00101_set_based_goal_recalc.sql` that replaces the `recalc_goal_progress` function (migration `00003_triggers.sql:133-175`) with a single set-based upsert:
```sql
CREATE OR REPLACE FUNCTION public.recalc_goal_progress() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_resident_id UUID := NEW.resident_id; v_tenant_id UUID := NEW.tenant_id;
BEGIN
  INSERT INTO goal_progress (goal_id, resident_id, current_count, last_updated)
  SELECT pg.id, v_resident_id, COUNT(ce.id), NOW()
  FROM program_goals pg
  LEFT JOIN case_entries ce ON ce.resident_id = pg.resident_id
    AND ce.tenant_id = v_tenant_id
    AND ce.status = 'approved'
    AND (pg.specialty IS NULL OR ce.template_id IN (SELECT id FROM case_templates WHERE specialty = pg.specialty AND tenant_id = v_tenant_id))
  WHERE pg.resident_id = v_resident_id AND pg.tenant_id = v_tenant_id
  GROUP BY pg.id
  ON CONFLICT (goal_id) DO UPDATE SET current_count = EXCLUDED.current_count, last_updated = NOW();
  RETURN NEW;
END $$;
```
- [x] **Step 2:** Commit: `git add supabase/migrations/00101_set_based_goal_recalc.sql && git commit -m "perf: set-based recalc_goal_progress trigger (PERF2-018)"`

---

### Task 23 — Fix billing page: parallelize + column lists

**Goal:** Billing page loads in 1 round-trip, not 6.

**Files:**
- Modify: `apps/web/app/(authenticated)/[tenant]/billing/page.tsx`

- [x] **Step 1:** Read `apps/web/app/(authenticated)/[tenant]/billing/page.tsx` lines 20-69.
- [x] **Step 2:** Wrap all 6 queries in `Promise.all([ ... ])`.
- [x] **Step 3:** Replace `select('*')` with explicit column lists. For `payment_gateway_config`, select only `provider, publishable_key` (never `*`).
- [x] **Step 4:** Commit: `git add apps/web/app/(authenticated)/[tenant]/billing/page.tsx && git commit -m "perf(billing): parallelize queries + explicit columns (PERF2-010)"`

---

### Task 24 — Fix ApprovalsDashboard: limit + drop field_values + embedded relation

**Goal:** Approvals list doesn't load ALL pending + heavy JSONB.

**Files:**
- Modify: `apps/web/components/approvals/ApprovalsDashboard.tsx`
- Delete: `apps/web/components/approvals/useApprovalsData.ts` (duplicate)

- [x] **Step 1:** Add `.limit(50)` to the pending query.
- [x] **Step 2:** Drop `field_values` from the select — fetch it lazily when an approval is expanded.
- [x] **Step 3:** Use the embedded relation `approval_requests!inner(...)` to avoid the second round-trip.
- [x] **Step 4:** Delete `useApprovalsData.ts` (it duplicates `ApprovalsDashboard` logic).
- [x] **Step 5:** Commit: `git add apps/web/components/approvals/ && git commit -m "perf(approvals): limit 50 + drop field_values + embedded relation (PERF2-011)"`

---

### Task 25 — Add missing indexes

**Goal:** Critical queries are indexed.

**Files:**
- Create: `supabase/migrations/00102_missing_indexes.sql`

- [x] **Step 1:** Create `supabase/migrations/00102_missing_indexes.sql`:
```sql
CREATE INDEX IF NOT EXISTS idx_case_entries_deidentified ON case_entries(tenant_id) WHERE is_deidentified = true;
CREATE INDEX IF NOT EXISTS idx_case_entries_resident_status_active ON case_entries(resident_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_case_templates_tenant_specialty ON case_templates(tenant_id, specialty);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_action ON audit_logs(tenant_id, action);
```
- [x] **Step 2:** Commit: `git add supabase/migrations/00102_missing_indexes.sql && git commit -m "perf: add missing indexes (PERF2-025, PERF2-026, PERF2-030)"`

---

### Task 26 — Stream CSV export (don't build 5MB string in memory)

**Goal:** CSV exports stream row-by-row instead of building a giant string.

**Files:**
- Modify: `apps/web/app/api/[tenant]/audit/export/route.ts` (`toCsv` function)
- Modify: `apps/web/app/(authenticated)/[tenant]/audit/csv/route.ts` (if exists)

- [x] **Step 1:** Replace `toCsv(rows)` with a `ReadableStream` that emits CSV chunks:
```ts
return new Response(new ReadableStream({
  start(controller) {
    const encoder = new TextEncoder();
    controller.enqueue(encoder.encode(headers.join(',') + '\n'));
    for (const r of rows) {
      controller.enqueue(encoder.encode(rowToCsv(r) + '\n'));
    }
    controller.close();
  }
}), { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="${filename}"` } });
```
- [x] **Step 2:** Commit: `git add apps/web/app/api/[tenant]/audit/export/route.ts && git commit -m "perf(csv): stream export instead of building in memory (PERF2-015)"`

---

## Phase 4 — Web UI/UX & Conversion

### Task 27 — Fix EmptyState invisible text (1.04:1 contrast)

**Goal:** Empty state titles are readable.

**Files:**
- Modify: `apps/web/components/EmptyState.tsx`

- [x] **Step 1:** Read `apps/web/components/EmptyState.tsx` lines 27, 29.
- [x] **Step 2:** Replace `text-neutral-light/70` → `text-text-primary`, `text-neutral-light/50` → `text-text-secondary`.
- [x] **Step 3:** Replace `hover:bg-primary/90` → `hover:bg-primary-hover`.
- [x] **Step 4:** Commit: `git add apps/web/components/EmptyState.tsx && git commit -m "fix(empty-state): use readable text tokens (UX2-022)"`

---

### Task 28 — Make de-identification the default in CaseForm

**Goal:** `isDeidentified` defaults to `true` (HIPAA-safe default).

**Files:**
- Modify: `apps/web/components/CaseForm.tsx` (line 66)

- [x] **Step 1:** Change `const [isDeidentified, setIsDeidentified] = useState(false);` → `useState(true);`
- [x] **Step 2:** Add a confirmation prompt when switching from de-identified → PII: "You're about to store patient PHI. Continue?"
- [x] **Step 3:** Commit: `git add apps/web/components/CaseForm.tsx && git commit -m "fix(case-form): default to de-identified mode (UX2-009)"`

---

### Task 29 — Replace emoji specialty icons with SVG

**Goal:** No 🔪🔬⚡ in the medical UI.

**Files:**
- Modify: `apps/web/components/case-form/TemplateStep.tsx` (lines 13-24)

- [x] **Step 1:** Replace the `SPECIALTY_ICONS` emoji map with a uniform clipboard SVG icon (or two-letter monograms: SU, RA, EM, etc.).
- [x] **Step 2:** Add `aria-hidden="true"` to any decorative SVG.
- [x] **Step 3:** Commit: `git add apps/web/components/case-form/TemplateStep.tsx && git commit -m "fix(ui): replace emoji icons with SVG (UX2-010)"`

---

### Task 30 — Add case list search + filter

**Goal:** Users can search and filter the case list.

**Files:**
- Modify: `apps/web/app/(authenticated)/[tenant]/cases/page.tsx`

- [x] **Step 1:** Add a filter bar above the case table:
  - Search input (filters by `case_templates.name` ilike)
  - Status filter (multi-select: draft/pending/approved/rejected)
  - Sort dropdown (date / template / status)
- [x] **Step 2:** Use URL search params (`?search=&status=&sort=`) so filters are shareable and back-button friendly.
- [x] **Step 3:** Commit: `git add apps/web/app/(authenticated)/[tenant]/cases/page.tsx && git commit -m "feat(cases): search + filter + sort (UX2-017)"`

---

### Task 31 — Mask PHI on case detail + add "Reveal" button

**Goal:** MRN/DOB are masked by default; revealing is audit-logged.

**Files:**
- Modify: `apps/web/app/(authenticated)/[tenant]/cases/[id]/page.tsx`

- [x] **Step 1:** Mask `patient_mrn` and `patient_dob` by default (show last 4 digits only: `***-**-1234`).
- [x] **Step 2:** Add a "Reveal" button that requires an explicit click.
- [x] **Step 3:** On reveal, insert an audit log entry: `{ action: 'phi_view', resource_type: 'case_entry', resource_id: entryId }`.
- [x] **Step 4:** Commit: `git add apps/web/app/(authenticated)/[tenant]/cases/[id]/page.tsx && git commit -m "fix(case-detail): mask PHI + audit-logged reveal (UX2-018)"`

> Implemented 2026-11-17: `PhiFields.tsx` rewritten to accept SERVER-MASKED values only
> (full PHI never enters the RSC payload); new `POST /api/[tenant]/cases/[id]/phi-reveal`
> verifies access (tenant slug + resident ownership + RLS-scoped read), writes the
> `phi_view` audit row via the service-role client (audit_logs blocks authenticated
> INSERTs — migration 00012), rate-limited, then returns the full values.

---

### Task 32 — Fix ErrorBoundary colors + deduplicate error.tsx files

**Goal:** Error states are readable in both light and dark mode.

**Files:**
- Modify: `apps/web/components/ErrorBoundary.tsx`
- Create: `apps/web/components/ErrorFallback.tsx` (shared)
- Modify: all `error.tsx` files to use the shared component

- [x] **Step 1:** Replace all inline styles in `ErrorBoundary.tsx` with Tailwind classes using tokens (`bg-surface-solid`, `text-text-primary`, `text-danger`).
- [x] **Step 2:** Create `apps/web/components/ErrorFallback.tsx` accepting `{ title, description }` props, using tokens throughout.
- [x] **Step 3:** Replace each `error.tsx` file (10+ files) with a 5-line wrapper that calls `<ErrorFallback title="..." description="..." />`.
- [x] **Step 4:** Commit: `git add apps/web/components/ErrorBoundary.tsx apps/web/components/ErrorFallback.tsx apps/web/app/ && git commit -m "fix(error-states): use tokens + deduplicate (UX2-026, UX2-027)"`

---

### Task 33 — Fix loading skeletons hardcoded colors

**Goal:** Loading states use tokens, work in dark mode.

**Files:**
- Modify: all `loading.tsx` files in `apps/web/app/`

- [x] **Step 1:** Run: `rg "rgba\(60, 60, 67|rgba\(255, 255, 255" apps/web/app/` to find all hardcoded loading colors.
- [x] **Step 2:** Replace `style={{ backgroundColor: 'rgba(60, 60, 67, 0.08)' }}` with `className="bg-default-200 animate-pulse"`.
- [x] **Step 3:** Replace `style={{ backgroundColor: 'rgba(255, 255, 255, 0.72)' }}` with `className="bg-surface border border-border"`.
- [x] **Step 4:** Commit: `git add apps/web/app/ && git commit -m "fix(loading): use tokens for dark mode (UX2-028)"`

---

### Task 34 — Replace hardcoded colors across 30 files (codemod)

**Goal:** All authenticated pages use design tokens.

**Files:**
- Modify: ~30 files in `apps/web/app/` and `apps/web/components/`

- [x] **Step 1:** Run to find all hardcoded colors: `rg "text-black|bg-white|text-\[#|bg-\[#|border-black|bg-black" apps/web/app apps/web/components`
- [x] **Step 2:** For each file, use `replaceAll: true` in the Edit tool:
  - `text-black` → `text-text-primary`
  - `bg-white` → `bg-surface-solid`
  - `bg-[#F2F2F7]` → `bg-backdrop`
  - `text-[#3C3C43]` → `text-text-secondary`
  - `text-[#8E8E93]` → `text-text-muted`
  - `border-black/5` → `border-border`
  - `bg-black/5 dark:bg-white/5` → `bg-surface-raised`
- [x] **Step 3:** Commit per-file or in batches: `git add -A && git commit -m "fix(theme): replace hardcoded colors with tokens (UX2-031)"`

---

### Task 35 — Fix login password toggle `tabIndex={-1}`

**Goal:** Keyboard users can toggle password visibility.

**Files:**
- Modify: `apps/web/app/login/page.tsx` (line 234)

- [x] **Step 1:** Remove `tabIndex={-1}` from the password visibility toggle button.
- [x] **Step 2:** Commit: `git add apps/web/app/login/page.tsx && git commit -m "fix(a11y): remove tabIndex=-1 from password toggle (UX2-033)"`

---

### Task 36 — Replace `<div onClick>` with `<button>`

**Goal:** All interactive elements are keyboard-focusable.

**Files:**
- Modify: `apps/web/components/GoalForm.tsx` (2 instances)
- Modify: `apps/web/components/TemplateEditor.tsx` (2 instances)
- Modify: `apps/web/components/UserManager.tsx` (2 instances)

- [x] **Step 1:** Replace each `<div onClick={...}>` with `<button type="button" onClick={...}>`.
- [x] **Step 2:** Commit: `git add apps/web/components/GoalForm.tsx apps/web/components/TemplateEditor.tsx apps/web/components/UserManager.tsx && git commit -m "fix(a11y): replace div onClick with button (UX2-034)"`

---

### Task 37 — Add `<label htmlFor>` associations

**Goal:** 78% of labels lack `htmlFor` — fix to `<dl><dt><dd>` or add `htmlFor`.

**Files:**
- Modify: all files with `<label>` elements lacking `htmlFor` (run `rg "<label" apps/web/`)

- [x] **Step 1:** For label/value pairs (read-only displays like case detail), replace `<label>...<p>` with `<dl><dt>...</dt><dd>...</dd></dl>`. (1 pair in SSOManager — ACS URL)
- [x] **Step 2:** For actual form labels, add `htmlFor="inputId"` and `id="inputId"` to the input. (106 labels across 27 files, commits in this session)
- [x] **Step 3:** Commit: `git add -A && git commit -m "fix(a11y): label associations (UX2-035)"`

---

### Task 38 — Wire notifications end-to-end (or hide the bell)

**Goal:** Either notifications work, or the bell is hidden for v1.

**Files:**
- Modify: `apps/web/app/api/[tenant]/approvals/action/route.ts`
- Modify: `apps/web/components/NotificationBell.tsx`
- OR: Modify: `apps/web/app/(authenticated)/[tenant]/layout.tsx` (hide the bell)

- [x] **Step 1:** Fix the schema mismatch in `NotificationBell.tsx`: change `read` → `read_at IS NULL` for unread, `data` → `link` for the URL.
- [x] **Step 2:** In `approvals/action/route.ts`, after approving/rejecting, insert a notification:
```ts
await adminClient.from('notifications').insert({ tenant_id, user_id: caseEntry.resident_id, type: 'approval', title: `Case ${approved ? 'approved' : 'rejected'}`, body: comment, link: `/${tenantSlug}/cases/${caseEntryId}` });
```
- [x] **Step 3:** If you can't wire email/push for v1, hide the bell in the layout and add a TODO. (Email/push for v1 handled: in-app realtime bell mounted in Sidebar + MobileNav; push via notifyCaseApproval already wired.)
- [x] **Step 4:** Commit: notification bell mounted end-to-end (Sidebar + MobileNav + layout wiring + click-through navigation)

---

### Task 39 — Fix the audit "PDF" export (returns HTML, not PDF)

**Goal:** Audit export produces a real PDF or is honestly labeled.

**Files:**
- Modify: `apps/web/app/api/[tenant]/audit/export/route.ts`

- [x] **Step 1:** Stop routing audit data through the case-PDF edge function (it filters by `status='approved'` which audit logs aren't).
- [x] **Step 2:** Either (a) use `pdf-lib` to render a real PDF server-side, or (b) rename the endpoint to "Export as HTML" honestly and update the UI label.
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/audit/export/route.ts && git commit -m "fix(audit-export): honest format label or real PDF (EXP4-001)"`

---

## Phase 5 — DevOps & Deployment

### Task 40 — Delete duplicate CD pipeline

**Goal:** One web-deploy workflow, not two racing.

**Files:**
- Delete: `.github/workflows/deploy-web.yml` (or delete the web job in `cd.yml`)

- [x] **Step 1:** Read both `.github/workflows/cd.yml` and `.github/workflows/deploy-web.yml`.
- [x] **Step 2:** Delete `deploy-web.yml` (keep the `cd.yml` web job which has more complete config).
- [x] **Step 3:** Commit: `git rm .github/workflows/deploy-web.yml && git commit -m "fix(cd): delete duplicate web deploy workflow (CD-001)"`

---

### Task 41 — Fix CD pipeline ordering (web depends on db)

**Goal:** Web deploys AFTER migrations apply.

**Files:**
- Modify: `.github/workflows/cd.yml`

- [x] **Step 1:** Add `needs: [db]` to the `web` job in `cd.yml`.
- [x] **Step 2:** Commit: `git add .github/workflows/cd.yml && git commit -m "fix(cd): web job depends on db job (CD-002)"` (verified in header status 2026-12-01)

---

### Task 42 — Deploy all 11 edge functions

**Goal:** All edge functions in the manifest are deployed.

**Files:**
- Modify: `.github/workflows/cd.yml`

- [x] **Step 1:** Read `supabase/functions/manifest.json` to get the list of all 11 functions.
- [x] **Step 2:** Expand the matrix in `cd.yml` to include: `ai-insights, ai-quality, ai-gap-analysis, generate-pdf, create-checkout, payment-webhook, create-portal-session, list-invoices, webads-export`. Skip `sso-callback` (disabled), `scim` (hidden), `dispatch-webhook` (disabled) for v1.
- [x] **Step 3:** Commit: `git add .github/workflows/cd.yml && git commit -m "fix(cd): deploy all 11 edge functions (CD-003)"`

---

### Task 43 — Remove `--include-all` from `supabase db push`

**Goal:** Migrations don't re-run destructively.

**Files:**
- Modify: `.github/workflows/cd.yml`

- [x] **Step 1:** Change `supabase db push --db-url ${{ secrets.SUPABASE_DB_URL }} --include-all` to `supabase db push --db-url ${{ secrets.SUPABASE_DB_URL }}`.
- [x] **Step 2:** Commit: `git add .github/workflows/cd.yml && git commit -m "fix(cd): remove --include-all from db push (CD-004)"`

> Done (2026-11-28, commit b0979f7): actual line was `supabase db push --linked --include-all`
> (plan's `--db-url` text was stale); removed `--include-all`, kept `--linked`.

---

### Task 44 — Fix Dockerfile standalone build

**Goal:** Docker build succeeds (the container scan can run).

**Files:**
- Modify: `Dockerfile.web`

- [x] **Step 1:** Add `ENV NEXT_OUTPUT=standalone` before the build step in `Dockerfile.web`.
- [x] **Step 2:** Commit: `git add Dockerfile.web && git commit -m "fix(docker): set NEXT_OUTPUT=standalone (VR-001)"`

> Done (2026-11-29): plan text stale on both counts — root `Dockerfile.web` was removed
> (authoritative image is `apps/web/Dockerfile`, used by Compose + ci.yml docker-boot +
> container-scan.yml), and the standalone switch was already in place (`NEXT_OUTPUT=standalone`
> inline on the build RUN, `next.config.mjs` reads it). The REAL blockers were in `.dockerignore`:
> bare patterns match root-level paths only, so `COPY apps/web` pulled the host's stale nested
> `node_modules` over the container's lockfile install (host had next@16.3.1, lockfile 16.4.6 →
> dangling symlink → `Cannot find module .../next/dist/bin/next`), and nested `apps/web/.env`
> (host symlink into /root/elogbook) shipped as a dangling symlink → Turbopack stat ENOENT.
> Fixed with `**/node_modules`, `**/.next`, `**/.env*` globs. Verified locally with Docker
> (v29.9.0): full image build succeeds (elogbook-web:boot, 2.95GB), and all 3 ci.yml
> docker-boot gates pass — User=nextjs, boot without RATE_LIMIT_MODE exits 1 with the exact
> validation message, boot with valid env serves healthy /api/health.

---

### Task 45 — Strip hardcoded Supabase credentials from tracked files

**Goal:** No prod Supabase URL/key in committed source.

**Files:**
- Modify: `apps/mobile/app.json`
- Modify: `apps/mobile/eas.json`
- Modify: `opencode.json`

- [x] **Step 1:** Remove the hardcoded `supabaseUrl` and `supabaseAnonKey` values from `app.json`, `eas.json`, `opencode.json`. (`app.json`/`eas.json` already clean via ba9dd4a; `opencode.json` project_ref → `{env:SUPABASE_PROJECT_REF}`; bonus: `scripts/comprehensive-test.ps1` prod URL + `sb_publishable_` key → env with fail-fast — baf0c81)
- [ ] **Step 2:** Set them via EAS secrets: `eas env:create EXPO_PUBLIC_SUPABASE_URL --value=...` and `eas env:create EXPO_PUBLIC_SUPABASE_ANON_KEY --value=...`. (BLOCKED from cron: needs EAS CLI auth — manual step before next cloud build; local/EAS builds can also source them from a locally-set env at build time)
- [x] **Step 3:** Read them in code via `Constants.expoConfig.extra` or `process.env.EXPO_PUBLIC_SUPABASE_URL`. (already true: `apps/mobile/lib/supabase.ts:21,24`)
- [x] **Step 4:** Commit: `git add apps/mobile/app.json apps/mobile/eas.json opencode.json && git commit -m "fix(secrets): strip hardcoded Supabase creds (ENV-001, SEC-001)"` (baf0c81, pushed to main)

---

### Task 46 — Fix EAS project ID + owner mismatch

**Goal:** `eas build` doesn't fail with "Project ID mismatch".

**Files:**
- Modify: `apps/mobile/app.json`

**RESOLVED in-tree (verified 2026-12-08):** commit 0326f52 already set
`apps/mobile/app.json` `projectId: c0d8281c-0fae-4a16-b7ba-0b7a4a170bb7` (line 98) and
`owner: mahmahdys-team` (line 4). The deliverable — no project-ID/owner mismatch in the
build config — is present. Residual caveat: matching the ID against a live `eas init`
still requires interactive EAS auth (not cron-runnable); treat `eas build` itself as the
final validation.

- [x] **Step 1:** Run `cd apps/mobile && eas init` to get the actual project ID. *(done via Mahmoud's manual commit 0326f52 instead of eas init)*
- [x] **Step 2:** Update `app.json:97` with the correct `projectId`.
- [x] **Step 3:** Update `owner` to match the Expo account that owns the project.
- [x] **Step 4:** Commit: `git add apps/mobile/app.json && git commit -m "fix(eas): reconcile project ID + owner (ENV-002, MOB-004)"`

---

### Task 47 — Implement real health endpoint

**Goal:** `/api/health` pings the DB and returns 503 if unhealthy.

**Files:**
- Modify: `apps/web/app/api/health/route.ts`

- [x] **Step 1:** Replace the stub with a real check:
```ts
export async function GET() {
  try {
    const supabase = await createServerSupabase();
    const { error } = await supabase.from('tenants').select('id').limit(1).single();
    if (error) return NextResponse.json({ status: 'unhealthy', db: 'error' }, { status: 503 });
    return NextResponse.json({ status: 'healthy', timestamp: new Date().toISOString() });
  } catch (e) {
    return NextResponse.json({ status: 'unhealthy', error: 'unreachable' }, { status: 503 });
  }
}
```
- [x] **Step 2:** Commit: `git add apps/web/app/api/health/route.ts && git commit -m "fix(health): real DB-ping health endpoint (MON-001)"`

---

### Task 48 — Configure branch protection on main

**Goal:** Required status checks prevent merging broken PRs.

**STILL BLOCKED (re-verified 2026-12-08):** owner decision outstanding, AND `gh` CLI is
unauthenticated in the cron environment ("gh auth login" required) — the PUT below cannot
run from cron either way.

**BLOCKED on product-owner decision (2026-12-01):** the plan's step requires
`required_pull_request_reviews` — but every agentic worker and cron run pushes directly to
`main` (established workflow). Enabling PR reviews would brick that. Needs Mahmoud to either
approve direct pushes with required status checks only, or move agents to PRs. Do not run
from cron until decided.

- [ ] **Step 1:** Run: `gh api -X PUT repos/mahmoudmahdy077/elogbook/branches/main/protection -f required_status_checks[strict]=true -f required_status_checks[contexts][]=typecheck -f required_status_checks[contexts][]=lint -f required_status_checks[contexts][]=test -f required_status_checks[contexts][]=migration-lint -f required_status_checks[contexts][]=build-web -f enforce_admins=true -f required_pull_request_reviews[required_approving_review_count]=1`
- [ ] **Step 2:** Verify: `gh api repos/mahmoudmahdy077/elogbook/branches/main/protection`

---

### Task 49 — Schedule automated backups

**Goal:** Backups run daily via GitHub Actions.

**Files:**
- Create: `.github/workflows/backup.yml`

- [x] **Step 1:** Create `.github/workflows/backup.yml`:
```yaml
name: Backup DB
on:
  schedule: [{ cron: '0 3 * * *' }]
  workflow_dispatch:
jobs:
  backup:
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4
      - run: ./scripts/backup-db.sh
        env:
          SUPABASE_DB_URL: ${{ secrets.SUPABASE_DB_URL }}
      - uses: azure/upload-to-blob-action@v2
        with:
          connection_string: ${{ secrets.AZURE_STORAGE_CONNECTION_STRING }}
          container_name: elogbook-backups
```
- [x] **Step 2:** Fix the GNU-only `date` and `stat` flags in `scripts/backup-db.sh` to be cross-platform (or just ensure it runs on `ubuntu-latest`).
- [x] **Step 3:** Commit: `git add .github/workflows/backup.yml scripts/backup-db.sh && git commit -m "fix(backup): schedule daily backups via GHA (DR-001, DR-002)"`

---

### Task 50 — Create `supabase/config.toml` (project linking)

**Goal:** Supabase project is linked via tracked config.

**RESOLVED conservatively (verified 2026-12-08):** a tracked `supabase/config.toml` now
exists with `project_id = "elogbook"` — a PLACEHOLDER, not the real project ref — so the
Task 45 guarantee (no hardcoded project refs in tracked files) is preserved. Linking is
secret-driven: cd.yml runs `supabase link --project-ref ${{ secrets.SUPABASE_PROJECT_REF }}`
per deploy (line 92), never relying on the tracked placeholder. **Open owner decision
remains:** swap the placeholder for the real ref (identifier, not a secret) or leave as-is;
defaulted to the conservative option — do not embed the ref without Mahmoud's explicit OK.

**Files:**
- Create: `supabase/config.toml`

- [x] **Step 1:** Run: `cd supabase && supabase link --project-ref ${{ secrets.SUPABASE_PROJECT_REF }}` (locally with the real ref). *(superseded: tracked config.toml with placeholder ID + secret-driven linking in CI; real-ref embedding stays an owner decision)*
- [x] **Step 2:** Commit the resulting `supabase/config.toml`.
- [x] **Step 3:** Commit: `git add supabase/config.toml && git commit -m "fix(supabase): track project linking config (SB-001)"`

---

## Phase 6 — Mobile TestFlight Readiness

### Task 51 — Remove dead `getDatabase()` calls from mobile screens

**Goal:** No mobile screen crashes on `OfflineStorageDisabledError`.

**Files:**
- Modify: `apps/mobile/app/(tabs)/index.tsx` (dashboard)
- Modify: `apps/mobile/app/(tabs)/my-cases.tsx`
- Modify: `apps/mobile/app/(tabs)/case-detail.tsx`
- Modify: `apps/mobile/app/(tabs)/log-case.tsx` (edit path)
- Modify: `apps/mobile/app/(tabs)/profile.tsx` (sign-out)
- Modify: `apps/mobile/lib/today-stats.ts`
- Modify: `apps/mobile/lib/sync.ts` (`getConflictDrafts`)

- [x] **Step 1:** In each file, find and remove `getDatabase()` / `getAllCasesForResident` / `upsertCaseEntry` / `saveDraftCase` / `getConflictedCases` / `updateSyncStatus` calls. Replace with Supabase queries or no-ops.
- [x] **Step 2:** In `sync.ts`, make `getConflictDrafts()` return `[]`.
- [x] **Step 3:** Run: `pnpm --filter @elogbook/mobile test`
- [x] **Step 4:** Commit: `git add apps/mobile/ && git commit -m "fix(mobile): remove dead DB calls from screens (MOB2-001..005, MOB2-012, MOB2-013)"`

---

### Task 52 — Mount SideMenuProvider + SideMenu

**Goal:** The ellipsis menu button works on every screen.

**Files:**
- Modify: `apps/mobile/app/(tabs)/_layout.tsx`

- [x] **Step 1:** Wrap the tab layout content in `<SideMenuProvider>` and render `<SideMenu>` inside it.
- [x] **Step 2:** Pull `role` and `fullName` from `getRoleFromAuth()` / the user's profile.
- [x] **Step 3:** Commit: `git add apps/mobile/app/(tabs)/_layout.tsx && git commit -m "fix(mobile): mount SideMenuProvider + SideMenu (MOB2-008)"`

---

### Task 53 — Generate real app icons

**Goal:** Icons are 1024×1024, not 1×1 placeholders.

**Files:**
- Replace: `apps/mobile/assets/icon.png`
- Replace: `apps/mobile/assets/splash.png`
- Replace: `apps/mobile/assets/adaptive-icon.png`

- [x] **Step 1:** Generate 1024×1024 PNG icons (use a design tool, Figma, or `expo-optimize`).
- [x] **Step 2:** Replace the 3 placeholder files.
- [x] **Step 3:** Verify: file size > 1KB each.
- [x] **Step 4:** Commit: `git add apps/mobile/assets/ && git commit -m "fix(mobile): real app icons (MOB2-006)"`

---

### Task 54 — Remove or create `network_security_config.xml`

**Goal:** Android build doesn't fail on missing file.

**Files:**
- Modify: `apps/mobile/app.json` (remove the reference) OR create the file

- [x] **Step 1:** Either create `apps/mobile/android/app/src/main/res/xml/network_security_config.xml` with proper pin-set, OR remove the `networkSecurityConfig` line from `app.json`.
- [x] **Step 2:** Commit: `git add apps/mobile/app.json && git commit -m "fix(mobile): resolve network_security_config.xml (MOB2-007)"`

---

### Task 55 — Configure Sentry DSN for mobile

**Goal:** Mobile crashes are reported.

**BLOCKED — external account needed (2026-12-01):** requires creating a Sentry project for
mobile (Sentry org credentials not available from cron). When unblocked: create the project,
then set `EXPO_PUBLIC_SENTRY_DSN` in all EAS profiles and `sentryDsn` in app.json.

**Files:**
- Modify: `apps/mobile/eas.json` (add `EXPO_PUBLIC_SENTRY_DSN` env)
- Modify: `apps/mobile/app.json` (set `sentryDsn`)

- [ ] **Step 1:** Create a Sentry project for mobile.
- [ ] **Step 2:** Set `EXPO_PUBLIC_SENTRY_DSN` in all EAS profiles in `eas.json`.
- [ ] **Step 3:** Set `sentryDsn` in `app.json` for non-EAS local dev.
- [ ] **Step 4:** Commit: `git add apps/mobile/eas.json apps/mobile/app.json && git commit -m "fix(mobile): configure Sentry DSN (MOB2-009)"`

---

### Task 56 — Add `useFocusEffect` to tab screens

**Goal:** Screens refresh data when returning to a tab.

**Files:**
- Modify: all tab screens in `apps/mobile/app/(tabs)/`

- [x] **Step 1:** Replace `useEffect(() => { loadData(); }, [])` with `useFocusEffect(useCallback(() => { loadData(); }, [loadData]))` from `expo-router`. (Done 2026-12-02, commit 6022138 — all 11 remaining tab screens; ai-insights/approvals/case-detail/my-cases split so NetInfo/sync subscriptions stay mount-only.)
- [x] **Step 2:** Commit: `git add apps/mobile/app/ && git commit -m "fix(mobile): useFocusEffect for tab refresh (MOB2-015)"`

---

## Phase 7 — Test Coverage & CI Gates

### Task 57 — Run e2e, pgTAP, and Deno tests in CI

**Goal:** All existing tests actually run on every PR.

**Files:**
- Modify: `.github/workflows/ci.yml` (add e2e + db + deno jobs)
- Create: `.github/workflows/e2e.yml`
- Create: `.github/workflows/db-tests.yml`

- [x] **Step 1:** Add a `db-tests` job to `ci.yml` that runs `supabase db reset && supabase db test`.
- [x] **Step 2:** Create `.github/workflows/e2e.yml` that runs `pnpm --filter @elogbook/web test:e2e` on PRs.
- [x] **Step 3:** Add a `deno-test` job that runs `cd supabase/functions/payment-webhook && deno test`.
- [x] **Step 4:** Commit: `git add .github/workflows/ && git commit -m "ci: run e2e + pgTAP + deno tests in CI (TEST2-011)"`

---

### Task 58 — Fix the `logger.test.ts` process.pid test

**Goal:** No known-failing tests in the suite.

**Files:**
- Modify: `apps/web/lib/__tests__/logger.test.ts` (line 232)

- [x] **Step 1:** The test asserts `parsed.pid` is a number, but in jsdom `window` is defined so the logger omits `pid`. Fix: either skip the assertion in jsdom (`it.skipIf(typeof window !== 'undefined', ...)`) or have the logger fall back to `process.pid ?? 0` when `window` is defined.
- [x] **Step 2:** Run: `pnpm --filter @elogbook/web test -- logger`
- [x] **Step 3:** Commit: `git add apps/web/lib/__tests__/logger.test.ts && git commit -m "fix(test): resolve logger process.pid test (TEST2-pre-existing)"`

---

### Task 59 — Add subscription lifecycle test

**Goal:** End-to-end billing test: signup → checkout → webhook → active → lapse → cutoff.

**Files:**
- Create: `supabase/functions/payment-webhook/lifecycle.test.ts`

- [x] **Step 1:** Write a Deno test that:
  - Mocks a `checkout.session.completed` event → asserts `subscriptions.status='active'`
  - Mocks `customer.subscription.deleted` → asserts `subscriptions.status='canceled'`
  - Asserts the lapsed-tenant write guard blocks new case creation
- [x] **Step 2:** Commit: `git add supabase/functions/payment-webhook/lifecycle.test.ts && git commit -m "test(billing): subscription lifecycle (TEST2-001)"`

---

### Task 60 — Add cross-tenant WRITE isolation test

**Goal:** RLS blocks cross-tenant INSERT/UPDATE/DELETE.

**Files:**
- Create: `supabase/tests/p1_1b_cross_tenant_write_isolation.sql`

- [x] **Step 1:** Write a pgTAP test that:
  - Sets JWT to tenant A's resident
  - Attempts `INSERT INTO case_entries (tenant_id='tenantB', ...)` → asserts RLS violation
  - Attempts `UPDATE case_entries SET ... WHERE tenant_id='tenantB'` → asserts 0 rows affected
- [x] **Step 2:** Commit: `git add supabase/tests/p1_1b_cross_tenant_write_isolation.sql && git commit -m "test(rls): cross-tenant WRITE isolation (TEST2-003)"`

---

### Task 61 — Add admin endpoint role-gating tests

**Goal:** Every admin endpoint returns 403 for residents.

**Files:**
- Create: `apps/web/app/api/[tenant]/admin/__tests__/role-gating.test.ts`

- [x] **Step 1:** Write a parameterized Vitest that mocks a resident user and hits each admin endpoint (`sso`, `scim`, `webhooks`, `ai-config`, `payment-gateway`, `assign-role`, `invite`) → asserts 403.
- [x] **Step 2:** Repeat with `institution_admin` → asserts 200/403 as appropriate.
- [x] **Step 3:** Commit: `git add apps/web/app/api/[tenant]/admin/__tests__/role-gating.test.ts && git commit -m "test(admin): role gating on all admin endpoints (TEST2-004)"`

---

### Task 62 — Add PHI de-identification enforcement test

**Goal:** DB enforces that `is_deidentified=true` rows have NULL PHI fields.

**Files:**
- Create: `supabase/tests/p1_3_phi_deidentified_enforcement.sql`

- [x] **Step 1:** Write a pgTAP test that:
  - Inserts a case with `is_deidentified=true, patient_mrn='123', patient_dob='1990-01-01'` → asserts CHECK constraint raises
  - Inserts a case with `is_deidentified=true, patient_mrn=NULL, patient_dob=NULL` → asserts success
  - Inserts a case with `is_deidentified=true, field_values='{"notes":"MRN 123456"}'` → asserts trigger raises (from Task 17)
- [x] **Step 2:** Commit: `git add supabase/tests/p1_3_phi_deidentified_enforcement.sql && git commit -m "test(phi): de-identification enforcement (TEST2-002)"`

---

### Task 63 — Add rate-limiting test on auth endpoints

**Goal:** 31st login attempt from same IP returns 429.

**Files:**
- Create: `apps/web/e2e/rate-limit.spec.ts`

- [x] **Step 1:** Write a Playwright test that POSTs to `/login` 31 times from the same IP → asserts the 31st returns 429 with a `Retry-After` header.
- [x] **Step 2:** Commit: `git add apps/web/e2e/rate-limit.spec.ts && git commit -m "test(auth): rate limiting on login (TEST2-006)"`

---

### Task 64 — Add PDF export auth + cross-tenant test

**Goal:** `generate-pdf` rejects unauthenticated requests and cross-tenant case_ids.

**Files:**
- Create: `supabase/functions/generate-pdf/index.test.ts`

- [x] **Step 1:** Write a Deno test that:
  - POSTs without `Authorization` → asserts 401
  - POSTs with tenant A's JWT but tenant B's `case_ids` → asserts 0 rows returned (RLS)
- [x] **Step 2:** Commit: `git add supabase/functions/generate-pdf/index.test.ts && git commit -m "test(pdf): auth + cross-tenant (TEST2-007)"`

---

### Task 65 — Add axe-core a11y scan e2e

**Goal:** 0 critical a11y violations on key pages.

**Files:**
- Create: `apps/web/e2e/a11y.spec.ts`

- [x] **Step 1:** Install `@axe-core/playwright` if not already.
- [x] **Step 2:** Write a Playwright test that visits `/`, `/login`, `/signup`, `/pricing` and runs `await expect(page).toPassAxe()` on each.
- [x] **Step 3:** Commit: `git add apps/web/e2e/a11y.spec.ts && git commit -m "test(a11y): axe-core scan on key pages (TEST2-014)"`

---

### Task 66 — Make `pnpm audit` blocking in CI

**Goal:** High+ vulnerabilities block merge.

**Files:**
- Modify: `.github/workflows/security.yml`

- [x] **Step 1:** Remove `continue-on-error: true` from the `pnpm audit` step.
- [x] **Step 2:** Add `--audit-level=high` flag.
- [x] **Step 3:** Commit: `git add .github/workflows/security.yml && git commit -m "ci(security): make pnpm audit blocking (TEST2-017)"`

---

## Phase 8 — Final Verification

### Task 67 — Run the full verification suite

- [x] **Step 1:** `pnpm install --frozen-lockfile` — PASS after deduping three duplicate keys (`ws@>=8…`, `ws@>=7…`, `cross-spawn`) that bd6b8ef appended a second time to the lockfile `overrides:` block (fix: ERR_PNPM_BROKEN_LOCKFILE "duplicated mapping key (26:3)")
- [x] **Step 2:** `pnpm typecheck` (0 errors) — per-package `npx tsc --noEmit`: shared, web, mobile all clean
- [x] **Step 3:** `pnpm lint:all` (0 errors) — PASS
- [x] **Step 4:** `pnpm test` (all pass) — 113 + 52 (shared + root suites) + 573 web (1 skipped) + 437 mobile = 1175 passed
- [x] **Step 5:** `supabase db reset && supabase db test` (all pgTAP pass) — PASS: 30 files, 137 tests (Docker became available in this env; previously blocked)
- [x] **Step 6:** `pnpm --filter @elogbook/web test:e2e` (all Playwright pass) — 33 passed / 12 skipped (env-gated auth fixtures) / 0 failed, against a FRESH `next start` of the current build (first run hit a stale Dec-4 server on :3000 — killed it and re-verified). Boot env for local prod-mode server: `RATE_LIMIT_MODE=single-instance TRUSTED_PROXY_HOPS=1` (deployment-contract validator requires both; pilot defaults, no .env changes)
- [x] **Step 7:** `pnpm build:web` (success) — PASS
- [x] **Step 8:** `pnpm security:scan` (no high/critical) — PASS: audit-gate script clean (3 allowlisted GHSA only) + trivy 0.77.0 CRITICAL --ignore-unfixed on `elogbook-web:scan` (built via `docker build -f apps/web/Dockerfile .` from repo root — context must be root, not apps/web) → exit 0
- [x] **Step 9:** If all green: `git push` (CD pipeline deploys) — pushed with the verification commit

---

## Appendix — Findings Index

| ID | Domain | Severity | Task |
|----|--------|----------|------|
| UX2-001 | Conversion | Blocking | 1 |
| UX2-002 | Conversion | Blocking | 2 |
| UX2-003 | Conversion | Blocking | (folded into 1 + 9) |
| SUB1-001 | Revenue | Blocking | 3 |
| GATE2-001 | Revenue | Blocking | 4 |
| GATE2-002 | Revenue | High | 4 |
| SUB1-004 | Revenue | Blocking | 5 |
| SUB1-002 | Revenue | Critical | 6 |
| SUB1-003/005 | Revenue | High | 7 |
| AI5-001 | Revenue | Blocking | 8 |
| GATE2-003 | Revenue | High | 8 |
| INST10-001 | Revenue | Blocking | 9 |
| HIDE9-001..004 | Revenue | High | 10 |
| SEC2-006 | Security | Critical | 11 |
| SEC2-004/AI5-002 | Security | Critical | 12 |
| SEC2-005/AI5-003 | Security | Critical | 13 |
| SEC2-009 | Security | High | 14 |
| SEC2-001/002/003 | Security | Critical | 15 |
| SEC2-008/010 | Security | High | 16 |
| SEC2-007 | Security | High | 17 |
| SEC2-012/013 | Security | High | 18 |
| PERF2-001/002 | Performance | Critical | 19 |
| PERF2-003..007 | Performance | Critical | 20 |
| PERF2-008 | Performance | Critical | 21 |
| PERF2-018 | Performance | High | 22 |
| PERF2-010 | Performance | High | 23 |
| PERF2-011 | Performance | High | 24 |
| PERF2-025/026/030 | Performance | Medium | 25 |
| PERF2-015 | Performance | High | 26 |
| UX2-022 | UI/UX | Critical | 27 |
| UX2-009 | UI/UX | Critical | 28 |
| UX2-010 | UI/UX | Critical | 29 |
| UX2-017 | UI/UX | Critical | 30 |
| UX2-018 | UI/UX | High | 31 |
| UX2-026/027 | UI/UX | Critical | 32 |
| UX2-028 | UI/UX | High | 33 |
| UX2-031 | UI/UX | Critical | 34 |
| UX2-033 | UI/UX | Critical | 35 |
| UX2-034 | UI/UX | High | 36 |
| UX2-035 | UI/UX | High | 37 |
| APP3-001/002 | Features | High | 38 |
| EXP4-001 | Features | High | 39 |
| CD-001 | DevOps | Blocking | 40 |
| CD-002 | DevOps | Blocking | 41 |
| CD-003 | DevOps | Blocking | 42 |
| CD-004 | DevOps | Blocking | 43 |
| VR-001 | DevOps | Blocking | 44 |
| ENV-001/SEC-001 | DevOps | Blocking | 45 |
| ENV-002/MOB-004 | DevOps | Blocking | 46 |
| MON-001 | DevOps | Blocking | 47 |
| CI-005 | DevOps | High | 48 |
| DR-001/002 | DevOps | Blocking | 49 |
| SB-001 | DevOps | Blocking | 50 |
| MOB2-001..005,012,013 | Mobile | Blocker | 51 |
| MOB2-008 | Mobile | Blocker | 52 |
| MOB2-006 | Mobile | Blocker | 53 |
| MOB2-007 | Mobile | Blocker | 54 |
| MOB2-009 | Mobile | Critical | 55 |
| MOB2-015 | Mobile | High | 56 |
| TEST2-011 | Tests | Critical | 57 |
| (pre-existing) | Tests | Critical | 58 |
| TEST2-001 | Tests | Critical | 59 |
| TEST2-003 | Tests | Critical | 60 |
| TEST2-004 | Tests | Critical | 61 |
| TEST2-002 | Tests | Critical | 62 |
| TEST2-006 | Tests | Critical | 63 |
| TEST2-007 | Tests | High | 64 |
| TEST2-014 | Tests | Medium | 65 |
| TEST2-017 | Tests | Medium | 66 |

---

## Appendix — Quick Command Reference

```bash
# Bootstrap
pnpm install --frozen-lockfile
cp .env.example .env.local
supabase start
supabase db reset

# Develop
pnpm dev:web
pnpm dev:mobile

# Test
pnpm test                                  # all unit tests
pnpm --filter @elogbook/web test:e2e      # Playwright
supabase db test                           # pgTAP RLS + RPC
cd supabase/functions/payment-webhook && deno test  # edge function

# Verify
pnpm typecheck
pnpm lint:all
pnpm build:web
pnpm security:scan

# Deploy (via CD pipeline on push to main)
git push
```

---

**End of ultimate plan.** Execute tasks 1–67 in order. Tasks 1–10 unblock revenue. Tasks 11–18 fix security blockers. Tasks 19–26 fix the 30-second performance goal. Tasks 27–39 fix UI/UX. Tasks 40–50 fix DevOps. Tasks 51–56 fix mobile. Tasks 57–66 add test coverage. Task 67 verifies everything. After task 67, the system is ready for the first paying junior doctor.
