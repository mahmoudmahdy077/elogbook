/**
 * Platform-wide web announcements.
 *
 * Platform admins (AAL2) list, create, edit and deactivate announcements that
 * appear as banners across the web app, either platform-wide or targeted at a
 * single tenant. Writes go through
 * `save_platform_web_announcement`, which records the actor and before/after
 * in platform_audit_logs in the same transaction (fail closed).
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { parseAnnouncementInput } from '@/lib/announcements/web-announcements';
import {
  readPlatformWebAnnouncements,
  savePlatformWebAnnouncement,
} from '@/lib/announcements/platform-web-announcements';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 16 * 1024;

export async function GET() {
  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }
  const admin = createServiceRoleClient();
  const result = await readPlatformWebAnnouncements(admin);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({
    announcements: result.announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      severity: a.severity,
      active: a.active,
      starts_at: a.startsAt,
      expires_at: a.expiresAt,
      revision: a.revision,
      tenant_id: a.tenantId,
    })),
  });
}

export async function POST(request: Request) {
  if (parseInt(request.headers.get('content-length') ?? '0', 10) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  }
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const { allowed, retryAfter } = await checkRateLimit(`platform-announcements:${platform.user.id}`, 30);
  if (!allowed) return rateLimitResponse(retryAfter);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = parseAnnouncementInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const admin = createServiceRoleClient();
  const result = await savePlatformWebAnnouncement(admin, parsed.value, platform.user.id);
  if (!result.ok || !result.announcement) {
    const notFound = result.error?.includes('not found');
    return NextResponse.json(
      { error: result.error ?? 'Could not save announcement' },
      { status: notFound ? 404 : 500 },
    );
  }

  const a = result.announcement;
  return NextResponse.json({
    success: true,
    announcement: {
      id: a.id,
      title: a.title,
      body: a.body,
      severity: a.severity,
      active: a.active,
      starts_at: a.startsAt,
      expires_at: a.expiresAt,
      revision: a.revision,
      tenant_id: a.tenantId,
    },
  });
}
