/**
 * Read-only CSV export of tenant webhook delivery history.
 *
 * Requires an authenticated tenant admin/director (same guard and plan gate as
 * the other admin webhook routes), scopes every query to the tenant_id from
 * the verified profile, reuses the Webhooks page filter parser/query filters,
 * and exports at most MAX_DELIVERY_EXPORT_ROWS newest matching attempts.
 */

import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { tenantHasWebhooksPlan, WEBHOOKS_PLAN_ERROR } from '@/lib/webhooks/plan-gate';
import {
  MAX_DELIVERY_EXPORT_ROWS,
  buildDeliveriesCsv,
  deliveryDateRangeBounds,
  parseDeliveryHistoryParams,
  parseDeliveryRow,
  type RecentWebhookDelivery,
} from '@/lib/webhooks/deliveries';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: tenantSlug } = await params;

  const supabase = await createServerSupabase();
  const auth = await requireTenantAdmin(supabase, tenantSlug, [
    'director',
    'institution_admin',
    'admin',
  ]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const { profile } = auth;

  if (!(await tenantHasWebhooksPlan(supabase, profile.tenant_id))) {
    return NextResponse.json({ error: WEBHOOKS_PLAN_ERROR }, { status: 503 });
  }

  const searchParams = new URL(request.url).searchParams;
  const filters = parseDeliveryHistoryParams({
    webhook: searchParams.get('webhook') ?? undefined,
    result: searchParams.get('result') ?? undefined,
    event: searchParams.get('event') ?? undefined,
    from: searchParams.get('from') ?? undefined,
    to: searchParams.get('to') ?? undefined,
  });

  const adminClient = createServiceRoleClient();

  // Tenant webhooks are needed to resolve the deleted-webhook filter and
  // description names; never read URLs into the export.
  const { data: webhooks, error: webhooksError } = await adminClient
    .from('tenant_webhooks')
    .select('id, description')
    .eq('tenant_id', profile.tenant_id);
  if (webhooksError) {
    console.error('webhook deliveries export webhooks lookup error:', webhooksError.message);
    return NextResponse.json({ error: 'Failed to retrieve webhook deliveries' }, { status: 500 });
  }
  const webhookRows = (webhooks ?? []) as Array<{ id?: unknown; description?: unknown }>;
  const knownWebhookIds = webhookRows
    .map((w) => w.id)
    .filter((id): id is string => typeof id === 'string');

  let query = adminClient
    .from('tenant_webhook_deliveries') // tenant-scope-exempt: filtered by the caller's verified tenant_id — owner=human expiry=2026-12-31
    .select('id, webhook_id, event_type, status_code, succeeded, attempted_at, completed_at, response_body')
    .eq('tenant_id', profile.tenant_id);

  if (filters.onlyDeleted) {
    if (knownWebhookIds.length > 0) {
      query = query.not('webhook_id', 'in', `(${knownWebhookIds.join(',')})`);
    }
  } else if (filters.webhookId) {
    query = query.eq('webhook_id', filters.webhookId);
  }
  if (filters.outcome === 'succeeded') {
    query = query.eq('succeeded', true);
  } else if (filters.outcome === 'failed') {
    query = query.eq('succeeded', false);
  }
  if (filters.eventType) {
    query = query.eq('event_type', filters.eventType);
  }
  const bounds = deliveryDateRangeBounds(filters.from, filters.to);
  if (bounds.fromIso) query = query.gte('attempted_at', bounds.fromIso);
  if (bounds.toIso) query = query.lte('attempted_at', bounds.toIso);

  // One extra probe row detects truncation honestly.
  const { data: rows, error: deliveriesError } = await query
    .order('attempted_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MAX_DELIVERY_EXPORT_ROWS + 1);

  if (deliveriesError) {
    console.error('webhook deliveries export query error:', deliveriesError.message);
    return NextResponse.json({ error: 'Failed to retrieve webhook deliveries' }, { status: 500 });
  }

  const fetched = Array.isArray(rows) ? rows : [];
  const truncated = fetched.length > MAX_DELIVERY_EXPORT_ROWS;
  const deliveries: RecentWebhookDelivery[] = [];
  for (const row of fetched.slice(0, MAX_DELIVERY_EXPORT_ROWS)) {
    const parsed = parseDeliveryRow(row);
    if (parsed) deliveries.push(parsed);
  }

  const csv = buildDeliveriesCsv(deliveries, webhookRows);
  const filename = `webhook-deliveries-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Export-Row-Limit': String(MAX_DELIVERY_EXPORT_ROWS),
      'X-Export-Truncated': truncated ? 'true' : 'false',
    },
  });
}
