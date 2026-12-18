/**
 * Read helpers for recent tenant webhook delivery attempts shown on the
 * admin Webhooks page. Pure functions so the server page and tests share
 * one parser for loosely typed Supabase rows.
 */
export interface RecentWebhookDelivery {
  id: string;
  webhookId: string;
  eventType: string;
  statusCode: number | null;
  succeeded: boolean;
  attemptedAt: string;
  completedAt: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RECENT_DELIVERIES_LIMIT = 20;
/** How many recent attempts the admin page loads so filters reach past the last 20. */
export const RECENT_DELIVERIES_FETCH_LIMIT = 50;
/** Attempts shown per server-rendered page of delivery history. */
export const RECENT_DELIVERIES_PAGE_SIZE = RECENT_DELIVERIES_FETCH_LIMIT;
/** Upper bound on the ?page= query parameter to keep offsets bounded. */
export const MAX_DELIVERIES_PAGE = 1000;

/** Clamp an untrusted `?page=` search parameter to a positive page number. */
export function parseDeliveriesPage(raw: string | string[] | undefined | null): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return 1;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_DELIVERIES_PAGE);
}

/**
 * Inclusive Supabase `.range(from, to)` bounds for one page. The range spans
 * one extra row so the page can detect a following page without an exact count.
 */
export function deliveriesPageRange(page: number): { from: number; to: number } {
  const safePage = Number.isInteger(page) && page > 0 ? Math.min(page, MAX_DELIVERIES_PAGE) : 1;
  const from = (safePage - 1) * RECENT_DELIVERIES_PAGE_SIZE;
  return { from, to: from + RECENT_DELIVERIES_PAGE_SIZE };
}
/** Select value meaning "attempts for webhooks that no longer exist". */
export const DELETED_WEBHOOK_FILTER = '__deleted__';

export type DeliveryOutcomeFilter = 'all' | 'succeeded' | 'failed';

export interface DeliveryFilters {
  /** Exact webhook id, or empty/undefined for all webhooks. */
  webhookId?: string | null;
  /** Keep only attempts whose webhook is not in `knownWebhookIds`. */
  onlyDeleted?: boolean;
  knownWebhookIds?: string[];
  outcome?: DeliveryOutcomeFilter;
  eventType?: string | null;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(new Date(value).getTime());
}

export function parseDeliveryRow(row: unknown): RecentWebhookDelivery | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== 'string' || !UUID_RE.test(r.id)) return null;
  if (typeof r.webhook_id !== 'string' || !UUID_RE.test(r.webhook_id)) return null;
  if (typeof r.event_type !== 'string' || !r.event_type.trim()) return null;
  if (typeof r.succeeded !== 'boolean') return null;
  if (!isIsoDate(r.attempted_at)) return null;
  const statusCode = typeof r.status_code === 'number' && Number.isFinite(r.status_code)
    ? r.status_code
    : null;
  const completedAt = isIsoDate(r.completed_at) ? r.completed_at : null;
  return {
    id: r.id,
    webhookId: r.webhook_id,
    eventType: r.event_type.trim(),
    statusCode,
    succeeded: r.succeeded,
    attemptedAt: r.attempted_at,
    completedAt,
  };
}

export function summarizeRecentDeliveries(
  rows: unknown,
  limit: number = RECENT_DELIVERIES_LIMIT,
): RecentWebhookDelivery[] {
  if (!Array.isArray(rows)) return [];
  const parsed = rows
    .map(parseDeliveryRow)
    .filter((d): d is RecentWebhookDelivery => d !== null);
  parsed.sort((a, b) => new Date(b.attemptedAt).getTime() - new Date(a.attemptedAt).getTime());
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : RECENT_DELIVERIES_LIMIT;
  return parsed.slice(0, cap);
}

export function deliveryOutcomeLabel(delivery: Pick<RecentWebhookDelivery, 'succeeded' | 'statusCode' | 'completedAt'>): string {
  const code = delivery.statusCode !== null ? ` (${delivery.statusCode})` : '';
  if (delivery.succeeded) return `Delivered${code}`;
  if (delivery.statusCode !== null) return `Failed${code}`;
  if (delivery.completedAt === null) return 'No response';
  return 'Failed';
}

export function deliveryOutcomeClass(delivery: Pick<RecentWebhookDelivery, 'succeeded'>): string {
  return delivery.succeeded ? 'text-fg-success' : 'text-fg-danger';
}

/** Distinct event types present in the loaded attempts, sorted for a stable select. */
export function deliveryEventTypes(deliveries: RecentWebhookDelivery[]): string[] {
  return Array.from(new Set(deliveries.map((d) => d.eventType))).sort();
}

/**
 * Narrow the loaded recent attempts by webhook, outcome and event type.
 * Filters combine with AND; empty values mean "no restriction".
 */
export function filterWebhookDeliveries(
  deliveries: RecentWebhookDelivery[],
  filters: DeliveryFilters,
): RecentWebhookDelivery[] {
  const known = filters.knownWebhookIds ? new Set(filters.knownWebhookIds) : null;
  return deliveries.filter((delivery) => {
    if (filters.onlyDeleted) {
      if (known && known.has(delivery.webhookId)) return false;
    } else if (filters.webhookId && delivery.webhookId !== filters.webhookId) {
      return false;
    }
    if (filters.outcome === 'succeeded' && !delivery.succeeded) return false;
    if (filters.outcome === 'failed' && delivery.succeeded) return false;
    if (filters.eventType && delivery.eventType !== filters.eventType) return false;
    return true;
  });
}
