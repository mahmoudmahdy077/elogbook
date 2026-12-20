import { createServerSupabase } from '@/lib/supabase/server';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';
import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { getClientIp } from '@/lib/client-ip';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { escapeCsvCell } from '@/lib/csv';
import { normalizeAuditDateRange } from '@/lib/audit/export-range';
import { parseAuditExportFilters, SUSPICIOUS_AUDIT_ACTIONS } from '@/lib/audit/export-filters';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import type { UserRole } from '@/lib/supabase/auth';

const ALLOWED_ROLES: UserRole[] = ['director', 'institution_admin', 'admin'];
const MAX_EXPORT_ROWS = 10_000;

interface AuditLogRow {
  id: string;
  created_at: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  user_id: string | null;
  ip_address: string | null;
  changes: Record<string, unknown> | null;
}

/**
 * GET /api/[tenant]/audit/export
 *
 * Exports audit logs as CSV with optional date range filter.
 * Respects tenant isolation — only returns logs for the caller's tenant.
 *
 * The API contract is CSV-only: this route does NOT proxy PDF/HTML
 * rendering through edge functions (a past `format=pdf` branch silently
 * returned HTML because the generate-audit-pdf function never shipped).
 * UI label matches: "Export CSV".
 *
 * Query params:
 *   - startDate: ISO date string (inclusive lower bound)
 *   - endDate: ISO date string (inclusive upper bound)
 *   - action_type: exact audit action
 *   - resource_type: exact resource table
 *   - user_id: actor UUID
 *   - view=suspicious: only suspicious actions (ignored when action_type is set)
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  // ---- CSRF check ----
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  // ---- Rate limit by IP (10 req/min) ----
  const ip = getClientIp(request);

  const { allowed, retryAfter } = await checkRateLimit(`audit-export:${ip}`, 10);
  if (!allowed) return rateLimitResponse(retryAfter);

  // ---- Auth ----
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const epochError = await enforceSessionEpoch(supabase, user);
  if (epochError) return epochError;

  // ---- Get caller's profile + tenant ----
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile) {
    return NextResponse.json({ error: 'Profile not found' }, { status: 403 });
  }

  const tenant = profile.tenants as unknown as { slug: string };
  const { tenant: tenantSlug } = await params;

  // ---- Tenant slug validation ----
  if (tenant.slug !== tenantSlug) {
    return NextResponse.json({ error: 'Tenant mismatch' }, { status: 403 });
  }

  // ---- Role check ----
  if (!ALLOWED_ROLES.includes(profile.role as UserRole)) {
    return NextResponse.json(
      { error: 'Only directors and admins can export audit logs' },
      { status: 403 },
    );
  }

  // ---- Parse query params ----
  const url = new URL(request.url);
  const startDate = url.searchParams.get('startDate');
  const endDate = url.searchParams.get('endDate');
  const format = url.searchParams.get('format') || 'csv';

  if (format !== 'csv') {
    return NextResponse.json(
      { error: 'format must be "csv"' },
      { status: 400 },
    );
  }

  // Date-only "To" values used to compare as midnight at the start of the
  // day, dropping everything logged on the chosen end date. Normalize both
  // bounds and reject malformed or inverted ranges with a clear 400.
  const range = normalizeAuditDateRange(startDate, endDate);
  if (!range.ok) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }

  const parsedFilters = parseAuditExportFilters(url.searchParams);
  if (!parsedFilters.ok) {
    return NextResponse.json({ error: parsedFilters.error }, { status: 400 });
  }
  const filters = parsedFilters.filters;

  // ---- Query audit logs ----
  let query = supabase
    .from('audit_logs')
    .select('id, created_at, action, resource_type, resource_id, user_id, ip_address, changes')
    .eq('tenant_id', profile.tenant_id)
    .order('created_at', { ascending: false })
    .limit(MAX_EXPORT_ROWS);

  if (range.fromIso) {
    query = query.gte('created_at', range.fromIso);
  }
  if (range.toIso) {
    query = query.lte('created_at', range.toIso);
  }
  if (filters.actionType) {
    query = query.eq('action', filters.actionType);
  } else if (filters.view === 'suspicious') {
    query = query.in('action', [...SUSPICIOUS_AUDIT_ACTIONS]);
  }
  if (filters.resourceType) {
    query = query.eq('resource_type', filters.resourceType);
  }
  if (filters.userId) {
    query = query.eq('user_id', filters.userId);
  }

  const { data: logs, error } = await query;

  if (error) {
    console.error('Failed to query audit logs for export', { error: error.message });
    return NextResponse.json(
      { error: 'Failed to retrieve audit logs' },
      { status: 500 },
    );
  }

  const rows = (logs ?? []) as AuditLogRow[];

  // ---- Log the export in the audit trail ----
  // audit_logs blocks client INSERTs (RLS: pg_trigger_depth() >= 1), so the
  // caller's client cannot write this row. The service-role client is used
  // only after the caller's tenant and role were verified above. If the row
  // cannot be written the export fails closed: no bulk audit export leaves
  // without its own audit record.
  const adminClient = createServiceRoleClient();
  const { error: auditError } = await adminClient.from('audit_logs').insert({
    tenant_id: profile.tenant_id,
    user_id: user.id,
    action: 'audit_export',
    resource_type: 'audit',
    resource_id: profile.tenant_id,
    changes: {
      row_count: rows.length,
      format,
      date_range: {
        start: range.from,
        end: range.to,
        start_iso: range.fromIso,
        end_iso: range.toIso,
      },
      filters: {
        action_type: filters.actionType,
        resource_type: filters.resourceType,
        user_id: filters.userId,
        view: filters.view,
      },
    },
  });

  if (auditError) {
    console.error('Failed to record audit export', { error: auditError.message });
    return NextResponse.json(
      { error: 'Failed to record the audit export' },
      { status: 500 },
    );
  }

  // ---- CSV response ----
  const filename = `audit-export-${new Date().toISOString().slice(0, 10)}.csv`;
  const csvHeaders = ['id', 'created_at', 'action', 'resource_type', 'resource_id', 'user_id', 'ip_address'];
  return new Response(new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(csvHeaders.join(',') + '\n'));
      for (const r of rows) {
        controller.enqueue(encoder.encode(rowToCsv(r) + '\n'));
      }
      controller.close();
    }
  }), { headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="${filename}"` } });
}

// ---- Helpers ----

function rowToCsv(r: AuditLogRow): string {
  const csvHeaders = ['id', 'created_at', 'action', 'resource_type', 'resource_id', 'user_id', 'ip_address'];
  return csvHeaders.map((h) => escapeCsvCell((r as unknown as Record<string, unknown>)[h])).join(',');
}



