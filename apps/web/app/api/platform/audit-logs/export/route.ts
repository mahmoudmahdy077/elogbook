/**
 * CSV export of the read-only platform audit trail.
 *
 * Platform admins (AAL2) only. Applies the same action and inclusive UTC
 * date-range filters as the viewer, reads through the service client after
 * the guard, and never exposes writes. The export itself is not written back
 * to platform_audit_logs (writes there happen only inside platform RPCs).
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { escapeCsvCell } from '@/lib/csv';
import {
  isAuditActionFilter,
  isAuditActorFilter,
  isAuditResourceFilter,
  normalizeAuditDateRange,
  parseAuditLogRow,
  type PlatformAuditEntry,
} from '@/lib/platform/audit-log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_EXPORT_ROWS = 10_000;
const CSV_HEADERS = [
  'created_at',
  'action',
  'actor_user_id',
  'resource_type',
  'resource_id',
  'metadata',
] as const;

function entryToCsv(entry: PlatformAuditEntry): string {
  const values: Record<(typeof CSV_HEADERS)[number], unknown> = {
    created_at: entry.createdAt,
    action: entry.action,
    actor_user_id: entry.actorId,
    resource_type: entry.resourceType,
    resource_id: entry.resourceId,
    metadata: entry.metadata === null ? '' : JSON.stringify(entry.metadata),
  };
  return CSV_HEADERS.map((header) => escapeCsvCell(values[header])).join(',');
}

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

  const admin = createServiceRoleClient();
  let query = admin
    .from('platform_audit_logs')
    .select(
      'id, actor_user_id, action, resource_type, resource_id, before_state, after_state, metadata, created_at',
    );
  if (action) query = query.eq('action', action);
  if (resourceType) query = query.eq('resource_type', resourceType);
  if (actorId) query = query.eq('actor_user_id', actorId);
  if (range.fromIso) query = query.gte('created_at', range.fromIso);
  if (range.toIso) query = query.lte('created_at', range.toIso);

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MAX_EXPORT_ROWS);
  if (error) {
    return NextResponse.json(
      { error: 'Failed to retrieve the platform audit trail' },
      { status: 500 },
    );
  }

  const entries: PlatformAuditEntry[] = [];
  for (const row of Array.isArray(data) ? data : []) {
    const parsed = parseAuditLogRow(row);
    if (parsed) entries.push(parsed);
  }

  const lines = [CSV_HEADERS.join(','), ...entries.map(entryToCsv)];
  const filename = `platform-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(lines.join('\n') + '\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
