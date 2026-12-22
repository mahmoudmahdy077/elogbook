import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import WebhookManager from '@/components/WebhookManager';
import ErrorDisplay from '@/components/ErrorDisplay';
import PlanFeatureUnavailable from '@/components/PlanFeatureUnavailable';
import { getActivePlanFeatures, isPlanFeatureEnabled } from '@/lib/plans/feature-entitlement';
import {
  deliveryDateRangeBounds,
  deliveriesPageRange,
  deliveryEventOptions,
  deliveryPresetLinks,
  parseDeliveryHistoryParams,
  summarizeRecentDeliveries,
  RECENT_DELIVERIES_PAGE_SIZE,
  type DeliveryHistoryParams,
} from '@/lib/webhooks/deliveries';

type WebhooksSearchParams = Record<
  'page' | 'webhook' | 'result' | 'event' | 'from' | 'to',
  string | string[]
>;

export default async function AdminWebhooksPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenant: string }>;
  searchParams?: Promise<WebhooksSearchParams>;
}) {
  const [{ tenant: tenantSlug }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({} as WebhooksSearchParams),
  ]);
  const deliveriesQuery: DeliveryHistoryParams = parseDeliveryHistoryParams(resolvedSearchParams);
  const deliveriesPage = deliveriesQuery.page;
  const deliveriesRange = deliveriesPageRange(deliveriesPage);
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const { data: profile } = await supabase
    .from('profiles') // tenant-scope-exempt: user-scoped lookup by user_id (1:1), not tenant list — owner=human expiry=2026-12-31
    .select('id, role, tenant_id, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile) redirect('/login');

  const tenant = profile.tenants as unknown as { slug: string };
  if (!tenant || tenant.slug !== tenantSlug) redirect('/login');

  if (!['director', 'institution_admin', 'admin'].includes(profile.role)) {
    redirect('/login');
  }

  // Plan gate: webhooks is an Institution Enterprise feature. Mirror the API
  // gate so the page shows an honest unavailable state instead of a manager
  // whose requests would all return 503.
  const planFeatures = await getActivePlanFeatures(supabase, profile.tenant_id);
  if (!isPlanFeatureEnabled(planFeatures, 'webhooks')) {
    return (
      <div>
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Webhook Configuration</h1>
          <Link
            href={`/${tenantSlug}/admin`}
            className="text-sm text-fg-primary hover:underline"
          >
            ← Back to Admin
          </Link>
        </div>
        <PlanFeatureUnavailable tenantSlug={tenantSlug} featureLabel="Webhooks" />
      </div>
    );
  }

  // Fetch webhooks using service role (bypass RLS to read all)
  const adminClient = createServiceRoleClient();
  const { data: webhooks, error: webhooksError } = await adminClient
    .from('tenant_webhooks')
    .select('id, url, events, is_active, description, created_at')
    .eq('tenant_id', profile.tenant_id)
    .order('created_at', { ascending: false });

  if (webhooksError) {
    return <ErrorDisplay message={webhooksError.message} />;
  }

  // Fetch latest delivery status per webhook
  const webhookIds = (webhooks ?? []).map((w) => w.id);
  const deliveryMap = new Map<string, { last_sent: string | null; last_status: number | null; last_succeeded: boolean | null }>();

  if (webhookIds.length > 0) {
    const { data: deliveries } = await adminClient
      .from('tenant_webhook_deliveries') // tenant-scope-exempt: delivery is child of tenant_webhooks filtered by webhook_id tenant_id already — owner=human expiry=2026-12-31
      .select('webhook_id, attempted_at, status_code, succeeded')
      .in('webhook_id', webhookIds)
      .order('attempted_at', { ascending: false })
      .limit(webhookIds.length);

    for (const d of deliveries ?? []) {
      if (!deliveryMap.has(d.webhook_id)) {
        deliveryMap.set(d.webhook_id, {
          last_sent: d.attempted_at,
          last_status: d.status_code,
          last_succeeded: d.succeeded,
        });
      }
    }
  }

  const webhooksWithDelivery = (webhooks ?? []).map((w) => ({
    ...w,
    last_sent: deliveryMap.get(w.id)?.last_sent ?? null,
    last_status: deliveryMap.get(w.id)?.last_status ?? null,
    last_succeeded: deliveryMap.get(w.id)?.last_succeeded ?? null,
  }));

  // Recent delivery attempts across this tenant's webhooks so admins can see
  // more than the single latest status per endpoint when an integration fails.
  // Filters live in the URL query and are applied in the query so they cover
  // the full history, not only rows on the current page.
  let deliveriesQueryBuilder = adminClient
    .from('tenant_webhook_deliveries') // tenant-scope-exempt: filtered by the caller's verified tenant_id — owner=human expiry=2026-12-31
    .select('id, webhook_id, event_type, event_id, request_body, response_body, status_code, succeeded, attempted_at, completed_at')
    .eq('tenant_id', profile.tenant_id);

  if (deliveriesQuery.onlyDeleted) {
    if (webhookIds.length > 0) {
      deliveriesQueryBuilder = deliveriesQueryBuilder.not(
        'webhook_id',
        'in',
        `(${webhookIds.join(',')})`,
      );
    }
  } else if (deliveriesQuery.webhookId) {
    deliveriesQueryBuilder = deliveriesQueryBuilder.eq('webhook_id', deliveriesQuery.webhookId);
  }
  if (deliveriesQuery.outcome === 'succeeded') {
    deliveriesQueryBuilder = deliveriesQueryBuilder.eq('succeeded', true);
  } else if (deliveriesQuery.outcome === 'failed') {
    deliveriesQueryBuilder = deliveriesQueryBuilder.eq('succeeded', false);
  }
  if (deliveriesQuery.eventType) {
    deliveriesQueryBuilder = deliveriesQueryBuilder.eq('event_type', deliveriesQuery.eventType);
  }
  const deliveryBounds = deliveryDateRangeBounds(deliveriesQuery.from, deliveriesQuery.to);
  if (deliveryBounds.fromIso) {
    deliveriesQueryBuilder = deliveriesQueryBuilder.gte('attempted_at', deliveryBounds.fromIso);
  }
  if (deliveryBounds.toIso) {
    deliveriesQueryBuilder = deliveriesQueryBuilder.lte('attempted_at', deliveryBounds.toIso);
  }

  const { data: recentDeliveryRows, error: recentDeliveriesError } = await deliveriesQueryBuilder
    .order('attempted_at', { ascending: false })
    .order('id', { ascending: false })
    .range(deliveriesRange.from, deliveriesRange.to);
  const fetchedRows = recentDeliveryRows ?? [];
  const recentDeliveriesHasNext = fetchedRows.length > RECENT_DELIVERIES_PAGE_SIZE;
  const recentDeliveries = summarizeRecentDeliveries(
    fetchedRows.slice(0, RECENT_DELIVERIES_PAGE_SIZE),
    RECENT_DELIVERIES_PAGE_SIZE,
  );
  const availableDeliveryEvents = deliveryEventOptions(
    webhooks,
    recentDeliveries,
    deliveriesQuery.eventType,
  );
  // Server-rendered preset links match the audit trail quick ranges: computed
  // once on the server so the UTC "today" is stable across hydration.
  const presetLinks = deliveryPresetLinks(tenantSlug, deliveriesQuery);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Webhook Configuration</h1>
        <Link
          href={`/${tenantSlug}/admin`}
          className="text-sm text-fg-primary hover:underline"
        >
          ← Back to Admin
        </Link>
      </div>
      <WebhookManager
        tenantSlug={tenantSlug}
        initialWebhooks={webhooksWithDelivery}
        recentDeliveries={recentDeliveries}
        recentDeliveriesError={recentDeliveriesError?.message ?? null}
        recentDeliveriesPage={deliveriesPage}
        recentDeliveriesHasNext={recentDeliveriesHasNext}
        deliveryFilters={{
          webhookId: deliveriesQuery.webhookId,
          onlyDeleted: deliveriesQuery.onlyDeleted,
          outcome: deliveriesQuery.outcome,
          eventType: deliveriesQuery.eventType,
          from: deliveriesQuery.from,
          to: deliveriesQuery.to,
        }}
        deliveryEventOptions={availableDeliveryEvents}
        deliveryPresetLinks={presetLinks}
      />
    </div>
  );
}
