# Architecture — SKILLS25 loop 1 auth and session

**Product.** elogbook is a multi-tenant clinical logbook for residency programs: residents record cases, supervisors/directors approve, institution admins manage members and billing, platform operators manage tenants. The reviewed scope is authentication and session handling for the Next.js web app and the Expo mobile app.

**Principals and authority.**
- Anonymous visitor: sign-in, sign-up, password reset, public probes.
- Resident/supervisor/director/institution_admin/admin: a Supabase Auth user with a `profiles` row; the JWT carries `app_metadata.tenant_id` and `user_role`.
- Platform operator: a separate `platform_admins` registry entry, active profile, AAL2 and an epoch match; tenant role labels confer nothing.
- Service role: server-only, used by admin routes and GoTrue factor administration.

**Stack and deployment.** Next.js 16 (App Router, middleware/proxy), Supabase Auth (GoTrue), Postgres with RLS, `@supabase/ssr` cookies, Expo with `expo-secure-store`. Build/test: `pnpm typecheck`, `pnpm lint:all`, `pnpm --filter @elogbook/web build`, `supabase db test`, and the HTTP matrix (`apps/web/scripts/verify-http-tenant-matrix.mjs`). Local execution requires Docker for Supabase; the CI `http-matrix` job provides it. No external services are needed for the audited paths.

**Entry surfaces.**
- Web: `/login`, `/signup`, `/auth/callback`, `/auth/signout`, `/reset-password`, `/mfa/enroll`, `/mfa/verify`, `/api/auth/mfa/recovery`, and all `app/api/**` handlers (session guard + middleware).
- Mobile: `POST /api/mobile/v1/...` with a GoTrue bearer token; token storage in SecureStore.
- Database: `handle_new_user` trigger (invite binding), `auth_epoch` triggers, MFA recovery RPCs, RLS policies.
- Edge: `sso-callback` and `scim` are 503 stubs; no credential handling today.

**Trust boundaries.**
1. Anonymous → authenticated (password, invite, reset, callback).
2. AAL1 → AAL2 (TOTP challenge) for privileged roles and PHI/admin APIs.
3. Session → API route (cookie session, epoch, status, AAL).
4. Tenant → other tenant (JWT tenant, RLS, route slug checks).
5. User → platform operator (registry, AAL2, epoch).
6. Mobile bearer → API (GoTrue validation, profile/epoch).
7. User session → recovery codes and factor administration (the boundary behind the confirmed finding).

**Controls.** Middleware session refresh, origin CSRF check, per-IP rate limiting, tenant slug check, role-aware MFA gate, auth_epoch comparison, `session-guard` on 22 API routes plus both admin helpers, and audited platform factor reset. Cookie flags come from one shared option object; `HttpOnly` stays false for the browser client and Realtime, with a documented XSS residual.

**Deployment facts outside source.** Hosted GoTrue JWT/rotation/password/rate-limit values and the production `NEXT_PUBLIC_SITE_URL` are not in the repository; they are recorded as `needs_validation` (NV-1, NV-2).

**Limits.** Source review and local pgTAP/HTTP tests only; no production probing. The HTTP harness runs against a local Supabase stack with synthetic tenants and real AAL2 sessions.
