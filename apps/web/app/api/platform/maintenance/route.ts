/**
 * Platform-wide web maintenance controls.
 *
 * A platform admin (AAL2) can put the whole web app into full maintenance or
 * read-only mode. The write is validated here and applied by
 * `set_platform_web_maintenance`, which updates the singleton, appends a
 * revision, and records the actor/before/after in platform_audit_logs in one
 * transaction (audit failure rolls the change back).
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { parseWebMaintenanceInput } from '@/lib/maintenance/web-maintenance';
import {
  readPlatformWebMaintenance,
  setPlatformWebMaintenance,
} from '@/lib/maintenance/platform-web-maintenance';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 16 * 1024;

export async function GET() {
  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const admin = createServiceRoleClient();
  const result = await readPlatformWebMaintenance(admin);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  const { state, updatedAt, updatedBy } = result.record;
  return NextResponse.json({
    config: {
      mode: state.mode,
      message: state.message,
      expires_at: state.expiresAt,
      revision: state.revision,
      updated_at: updatedAt,
      updated_by: updatedBy,
    },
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

  const { allowed, retryAfter } = await checkRateLimit(`platform-maintenance:${platform.user.id}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = parseWebMaintenanceInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const admin = createServiceRoleClient();
  const result = await setPlatformWebMaintenance(admin, {
    mode: parsed.value.mode,
    message: parsed.value.message,
    expiresAt: parsed.value.expiresAt,
    actorId: platform.user.id,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }

  const { state } = result;
  return NextResponse.json({
    success: true,
    config: {
      mode: state.mode,
      message: state.message,
      expires_at: state.expiresAt,
      revision: state.revision,
    },
  });
}
