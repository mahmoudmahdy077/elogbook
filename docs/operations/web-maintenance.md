# Web maintenance and read-only mode

Platform operators can pause or freeze the **web app** for every tenant from
the platform console without deploying code. The control is separate from the
mobile policy (`platform_mobile_config` / tenant `mobile_app_config`), which
continues to merge and enforce as before.

## Modes

| Mode | What happens |
| --- | --- |
| `off` | Normal operation. Message and expiry are cleared. |
| `read_only` | Pages and `GET`/`HEAD`/`OPTIONS` requests work. State-changing requests (POST/PUT/PATCH/DELETE) are blocked: API routes return `403` JSON `{ "code": "maintenance_read_only", "error": "..." }`; non-API mutations get a 403. |
| `full` | Normal pages return a `503` maintenance HTML page; API routes return `503` JSON `{ "code": "maintenance_full", "error": "..." }`. |

Always reachable in every mode:

- `/api/health` and `/api/ready` (liveness/readiness probes);
- `/platform` and `/api/platform/*` (so a platform admin can turn it off).

In `full` mode the public pages (`/login`, `/privacy`, `/terms`, `/pricing`,
`/contact`, etc.) show the maintenance page instead of crashing.

## Turn it on

1. Sign in to the platform console (`/platform`) as a platform admin at AAL2
   (registry row in `platform_admins`, MFA verified).
2. Under **Web app maintenance, all tenants**, choose `Read-only` or
   `Full maintenance`, write the user-facing message (max 500 characters),
   optionally set an expiry (local time; stored UTC), and tick the confirmation
   box.
3. Save. The change is immediate on the next request handled by the proxy.

The UI calls `POST /api/platform/maintenance` with same-origin validation. The
route requires `requirePlatformAdmin` and applies the change through the
`set_platform_web_maintenance` RPC.

## Turn it off

Choose **Off — normal operation** and save. Turning off requires no
confirmation and clears the message and expiry. If an expiry was set, the
state automatically reports `off` once `expires_at` has passed, with no
cleanup job needed.

**Full-mode session note:** `full` maintenance also shows the maintenance page
on `/login`, so an operator whose console session has expired cannot sign back
in until the window expires or someone turns it off. Keep the `/platform` tab
open; alternatively use `read_only` (GET `/login` stays open) or use an expiry
shorter than the session lifetime. As a last resort, an engineer with
service-role access can call `set_platform_web_maintenance('off', null, null,
'<active-platform-admin-uuid>')` after owner approval.

## Enforcement and audit

- **Central enforcement:** `apps/web/lib/supabase/middleware.ts` (called from
  `apps/web/middleware.ts`) reads `get_web_maintenance_state()` on every
  matched request before auth/routing and applies the decision. Route handlers
  cannot be reached directly while the mode is active, except the operator and
  health paths above.
- **State read failure:** if the state RPC errors or is unreachable, the proxy
  logs `[proxy] maintenance check failed open` and continues to the normal auth
  and tenant guards (availability over hard fail). Check `/api/health` and
  logs if maintenance appears not to apply.
- **Audit trail:** each save writes, in one database transaction:
  - `platform_web_maintenance` (current mode, message, expiry, revision);
  - `platform_web_maintenance_revisions` (append-only before/after snapshot);
  - `platform_audit_logs` with `action = 'web_maintenance_update'`, the
    actor (`actor_user_id`), `resource_type = 'platform_web_maintenance'`,
    `before_state` and `after_state`.

  The audit table is append-only (UPDATE/DELETE rejected) and has no
  anon/authenticated grants. If the audit insert fails the whole change rolls
  back and the API returns `500` (fail closed). The RPC also re-checks that the
  actor has an active `platform_admins` row.

Inspect recent changes with the service role (never paste service keys into
shared files or chat):

```sql
SELECT created_at, actor_user_id, action, before_state, after_state
FROM public.platform_audit_logs
WHERE action = 'web_maintenance_update'
ORDER BY created_at DESC
LIMIT 20;
```

## Verify during an incident

```bash
curl -i https://<host>/api/health      # must stay 200 in every mode
curl -i https://<host>/api/ready       # must stay 200 when ready
curl -i https://<host>/api/example     # 503 JSON in full; 403 JSON on POST in read_only
```

Check the platform console loads and can switch the mode back to `off`.

## What this does not cover

- **Code, schema migrations, edge functions, secrets and environment changes**
  still go through the release pipeline and the deploy gate (Mahmoud's
  approval). This switch is not a deploy or rollback mechanism and cannot ship
  code or run SQL.
- **Direct Supabase access** is outside the Next.js proxy: PostgREST/RPC calls
  made straight to the Supabase URL with a user JWT, Realtime subscriptions,
  Storage uploads, mobile bearer traffic that does not pass through `/api/*`
  paths exempted by the proxy, and database cron/background jobs are **not**
  blocked by this mode. Mobile maintenance remains under the mobile policy
  panel.
- **Tenant lifecycle** (suspend/archive) remains the separate tenant status
  route/guard; this control is installation-wide only.
- **Static assets** under `_next/static` or with excluded extensions bypass
  middleware by design; they may still load from cache during maintenance.
- **Rate limiting/session revocation** are unchanged; read-only mode does not
  sign users out or invalidate sessions.
