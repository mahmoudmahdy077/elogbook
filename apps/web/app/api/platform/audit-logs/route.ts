/**
 * Read-only platform audit trail for the /platform console.
 *
 * Platform admins (AAL2) only. Reads the append-only platform_audit_logs table
 * through the service client after the guard; no writes are exposed here.
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import {
  isAuditActionFilter,
  isAuditActorFilter,
  isAuditResourceFilter,
  normalizeAuditDateRange,
  parseAuditLimit,
  parseAuditPage,
  readPlatformAuditLog,
} from '@/lib/platform/audit-log';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const url = new URL(request.url);
  const action = url.searchParams.get('action');
  if (action && !isAuditActionFilter(action)) {
    return NextResponse.json({ error: 'Invalid action filter' }, { status: 400 });
  }

  const resourceType = url.searchParams.get('resource_type');
  if (resourceType && !isAuditResourceFilter(resourceType)) {
    return NextResponse.json({ error: 'Invalid resource filter' }, { status: 400 });
  }

  const actorId = url.searchParams.get('actor_user_id');
  if (actorId && !isAuditActorFilter(actorId)) {
    return NextResponse.json({ error: 'Invalid actor filter' }, { status: 400 });
  }

  const range = normalizeAuditDateRange(
    url.searchParams.get('from'),
    url.searchParams.get('to'),
  );
  if (!range.ok) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }

  const limitParam = url.searchParams.get('limit');
  const page = parseAuditPage(url.searchParams.get('page'));
  const admin = createServiceRoleClient();
  const result = await readPlatformAuditLog(admin, {
    limit: limitParam,
    action: action || undefined,
    resourceType: resourceType || undefined,
    actorId: actorId || undefined,
    page,
    fromIso: range.fromIso,
    toIso: range.toIso,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({
    entries: result.entries,
    page: result.page,
    limit: parseAuditLimit(limitParam),
    hasNext: result.hasNext,
  });
}
