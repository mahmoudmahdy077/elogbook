# Platform-wide web announcements (S5-L2)

Platform admins can publish short banners shown at the top of every web page for all tenants.
This is separate from the mobile app announcement JSON and from web maintenance mode (S5-L1).

## Operator flow

1. Open `/platform` → **Web announcements, all tenants**.
2. Enter title (max 120 chars), message (max 1000 chars), severity (`info`, `warning`, `critical`), optional expiry.
3. **Publish announcement** makes it live immediately. **Edit** updates it; **Deactivate** hides it without deleting the row; **Reactivate** shows it again (with no expiry unless one is set).

Announcements are ordered critical → warning → info and capped at 5 live banners on public pages.

## Where it lives

- Migration: `supabase/migrations/20261215000000_web_announcements.sql` (stacked on S5-L1's `platform_audit_logs`).
- RPCs: `get_active_web_announcements()` (public live read, no actor ids), `save_platform_web_announcement(...)` (service_role only, checks active platform admin, writes audit row in the same transaction, fails closed).
- API: `GET/POST /api/platform/announcements` behind `requirePlatformAdmin`, CSRF origin check and rate limit.
- UI: `PlatformAnnouncementsPanel` on `/platform`; `AnnouncementBanner` server component in the root layout.
- Tests: `apps/web/lib/announcements/__tests__/web-announcements.test.ts`, `apps/web/app/api/platform/announcements/__tests__/route.test.ts`, `supabase/tests/s5_03_web_announcements.sql` (wired into CI `db-tests` together with S5-L1's `s5_02_web_maintenance.sql`).

## Rollback

Drop the two functions and the `platform_web_announcements` table (the audit rows in `platform_audit_logs` remain append-only). Revert the app commit.
