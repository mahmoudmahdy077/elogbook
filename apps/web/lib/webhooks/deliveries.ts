/**
 * Read helpers for recent tenant webhook delivery attempts shown on the
 * admin Webhooks page. Pure functions so the server page and tests share
 * one parser for loosely typed Supabase rows.
 */
import { storedPayloadProblem } from './redelivery';

export interface RecentWebhookDelivery {
  id: string;
  webhookId: string;
  eventType: string;
  statusCode: number | null;
  succeeded: boolean;
  attemptedAt: string;
  completedAt: string | null;
  /** True when the stored request can be safely re-sent as-is. */
  redeliverable?: boolean;
  /** Redacted, length-capped excerpt of the endpoint response, when stored. */
  responseExcerpt?: string;
}

/** Maximum visible length of a redacted response excerpt. */
export const MAX_RESPONSE_EXCERPT_LENGTH = 300;

const SECRET_KEY_RE =
  /(?:password|passwd|secret|token|api[_-]?key|authorization|credential|session|cookie)/i;

/**
 * Turn a stored webhook response body into a short, safe excerpt for the admin
 * deliveries table. Secrets, bearer/basic credentials and long token-like
 * strings are redacted before whitespace is collapsed and the text is capped;
 * missing, blank or non-string bodies produce null.
 */
export function buildResponseExcerpt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;

  let text = collapsed
    // Whole Authorization header/query segments, with or without a scheme.
    .replace(/\bAuthorization\s*[:=]\s*(?:(?:Bearer|Basic|Token)\s+)?[^\s"',;&}]+/gi, '[redacted]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',;&}]+/gi, '[redacted]')
    // JSON string values for sensitive keys.
    .replace(
      /"([^"\\]{1,80})"\s*:\s*"(?:[^"\\]|\\.)*"/g,
      (match, key: string) => (SECRET_KEY_RE.test(key) ? `"${key}":[redacted]` : match),
    )
    // key=value form fields for sensitive keys.
    .replace(
      /\b([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|authorization|credential|session|cookie)[A-Za-z0-9_-]*)=[^&\s"']+/gi,
      '$1=[redacted]',
    )
    // JWTs and long hex tokens that can appear without a key label.
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[redacted]');

  text = text.trim();
  if (text.length > MAX_RESPONSE_EXCERPT_LENGTH) {
    text = `${text.slice(0, MAX_RESPONSE_EXCERPT_LENGTH - 1).trimEnd()}…`;
  }
  return text;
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
  const eventType = r.event_type.trim();
  const parsed: RecentWebhookDelivery = {
    id: r.id,
    webhookId: r.webhook_id,
    eventType,
    statusCode,
    succeeded: r.succeeded,
    attemptedAt: r.attempted_at,
    completedAt,
    redeliverable:
      storedPayloadProblem({
        request_body: r.request_body,
        event_type: eventType,
        event_id: r.event_id,
      }) === null,
  };
  const responseExcerpt = buildResponseExcerpt(r.response_body);
  if (responseExcerpt !== null) parsed.responseExcerpt = responseExcerpt;
  return parsed;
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

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True only for a real calendar date written as YYYY-MM-DD. */
export function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_ONLY_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Quick UTC day ranges for the admin Webhooks delivery history date filter.
 *
 * Dates are date-only YYYY-MM-DD strings, matching the page and API date
 * inputs (which expand them to UTC day boundaries). "Last 7 days" includes
 * today plus the previous 6 UTC days.
 */

export const DELIVERY_DATE_PRESET_DEFS = [
  { id: 'last7', label: 'Last 7 days', days: 7 },
  { id: 'last30', label: 'Last 30 days', days: 30 },
] as const;

export type DeliveryDatePresetId = (typeof DELIVERY_DATE_PRESET_DEFS)[number]['id'];

const DELIVERY_PRESET_DAYS: Record<DeliveryDatePresetId, number> = { last7: 7, last30: 30 };

export function deliveryPresetDateRange(
  preset: DeliveryDatePresetId,
  now: Date = new Date(),
): { from: string; to: string } {
  if (!Number.isFinite(now.getTime())) {
    throw new RangeError('deliveryPresetDateRange requires a valid Date.');
  }
  const days = DELIVERY_PRESET_DAYS[preset];
  const toDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const fromDate = new Date(toDate.getTime());
  fromDate.setUTCDate(toDate.getUTCDate() - (days - 1));
  return {
    from: fromDate.toISOString().slice(0, 10),
    to: toDate.toISOString().slice(0, 10),
  };
}

export function deliveryDatePresetRanges(
  now: Date = new Date(),
): Array<{ id: DeliveryDatePresetId; label: string; from: string; to: string }> {
  return DELIVERY_DATE_PRESET_DEFS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    ...deliveryPresetDateRange(preset.id, now),
  }));
}

export interface DeliveryDatePresetLink {
  id: DeliveryDatePresetId;
  label: string;
  from: string;
  to: string;
  href: string;
}

/**
 * Preset links for the admin Webhooks history filter: override the date range,
 * keep the other active filters, and reset pagination to page 1 (which omits
 * the `page` query parameter).
 */
export function deliveryPresetLinks(
  tenantSlug: string,
  query: DeliveryHistoryQuery,
  now: Date = new Date(),
): DeliveryDatePresetLink[] {
  return deliveryDatePresetRanges(now).map((preset) => ({
    id: preset.id,
    label: preset.label,
    from: preset.from,
    to: preset.to,
    href: webhooksHistoryHref(
      tenantSlug,
      { ...query, from: preset.from, to: preset.to },
      1,
    ),
  }));
}

/**
 * Convert inclusive YYYY-MM-DD URL dates to UTC timestamp bounds for the
 * attempted_at column. Invalid dates are ignored; an inverted range yields
 * both bounds and therefore honestly matches no rows.
 */
export function deliveryDateRangeBounds(
  from: string | null | undefined,
  to: string | null | undefined,
): { fromIso: string | null; toIso: string | null } {
  return {
    fromIso: isValidDateOnly(from) ? `${from}T00:00:00.000Z` : null,
    toIso: isValidDateOnly(to) ? `${to}T23:59:59.999Z` : null,
  };
}

/** Parsed URL query state for the admin recent-deliveries table. */
export interface DeliveryHistoryQuery {
  webhookId: string | null;
  onlyDeleted: boolean;
  outcome: DeliveryOutcomeFilter;
  eventType: string | null;
  /** Inclusive UTC start date (YYYY-MM-DD) or null for no lower bound. */
  from: string | null;
  /** Inclusive UTC end date (YYYY-MM-DD) or null for no upper bound. */
  to: string | null;
}

export interface DeliveryHistoryParams extends DeliveryHistoryQuery {
  page: number;
}

export const ALL_DELIVERY_FILTERS: DeliveryHistoryQuery = {
  webhookId: null,
  onlyDeleted: false,
  outcome: 'all',
  eventType: null,
  from: null,
  to: null,
};

function firstParam(value: string | string[] | undefined | null): string | undefined {
  return Array.isArray(value) ? value[0] : value ?? undefined;
}

/**
 * Parse the admin Webhooks page URL query. Invalid values are ignored rather
 * than trusted: unknown webhook ids, unknown result values and blank events
 * fall back to "no restriction".
 */
export function parseDeliveryHistoryParams(searchParams?: {
  page?: string | string[];
  webhook?: string | string[];
  result?: string | string[];
  event?: string | string[];
  from?: string | string[];
  to?: string | string[];
} | null): DeliveryHistoryParams {
  const page = parseDeliveriesPage(searchParams?.page);
  const rawWebhook = firstParam(searchParams?.webhook)?.trim() ?? '';
  const onlyDeleted = rawWebhook === DELETED_WEBHOOK_FILTER;
  const webhookId = !onlyDeleted && UUID_RE.test(rawWebhook) ? rawWebhook : null;

  const rawResult = firstParam(searchParams?.result)?.trim() ?? '';
  const outcome: DeliveryOutcomeFilter =
    rawResult === 'succeeded' || rawResult === 'failed' ? rawResult : 'all';

  const rawEvent = firstParam(searchParams?.event)?.trim() ?? '';
  const eventType = rawEvent.length > 0 && rawEvent.length <= 100 ? rawEvent : null;

  const rawFrom = firstParam(searchParams?.from)?.trim() ?? '';
  const from = isValidDateOnly(rawFrom) ? rawFrom : null;
  const rawTo = firstParam(searchParams?.to)?.trim() ?? '';
  const to = isValidDateOnly(rawTo) ? rawTo : null;

  return { page, webhookId, onlyDeleted, outcome, eventType, from, to };
}

export function hasDeliveryFilters(query: DeliveryHistoryQuery): boolean {
  return Boolean(
    query.webhookId ||
      query.onlyDeleted ||
      (query.outcome && query.outcome !== 'all') ||
      query.eventType ||
      query.from ||
      query.to,
  );
}

/** Build an admin Webhooks URL that preserves active filters across pages. */
export function webhooksHistoryHref(
  tenantSlug: string,
  query: DeliveryHistoryQuery | DeliveryHistoryParams,
  page: number = 1,
): string {
  const params = new URLSearchParams();
  if (query.onlyDeleted) params.set('webhook', DELETED_WEBHOOK_FILTER);
  else if (query.webhookId) params.set('webhook', query.webhookId);
  if (query.outcome && query.outcome !== 'all') params.set('result', query.outcome);
  if (query.eventType) params.set('event', query.eventType);
  if (isValidDateOnly(query.from)) params.set('from', query.from);
  if (isValidDateOnly(query.to)) params.set('to', query.to);
  const safePage = Number.isInteger(page) && page > 1 ? Math.min(page, MAX_DELIVERIES_PAGE) : 1;
  if (safePage > 1) params.set('page', String(safePage));
  const queryString = params.toString();
  const base = `/${encodeURIComponent(tenantSlug)}/admin/webhooks`;
  return queryString ? `${base}?${queryString}` : base;
}

/** Stable option list for the event filter: subscribed events, loaded rows and any selected event. */
export function deliveryEventOptions(
  webhooks: Array<{ events?: unknown } | null | undefined> | null | undefined,
  deliveries: RecentWebhookDelivery[],
  selected?: string | null,
): string[] {
  const events = new Set<string>(deliveryEventTypes(deliveries));
  for (const webhook of webhooks ?? []) {
    if (!webhook || !Array.isArray(webhook.events)) continue;
    for (const event of webhook.events) {
      if (typeof event === 'string' && event.trim()) events.add(event.trim());
    }
  }
  if (selected && selected.trim()) events.add(selected.trim());
  return Array.from(events).sort();
}


/** Maximum rows included in one delivery-history CSV export (newest first). */
export const MAX_DELIVERY_EXPORT_ROWS = 5000;

/** Columns exported for delivery history: displayed metadata only, never request bodies or URLs. */
export const DELIVERY_CSV_HEADERS = [
  'attempted_at',
  'completed_at',
  'event_type',
  'webhook_id',
  'webhook_name',
  'result',
  'succeeded',
  'http_status',
  'duration_ms',
  'response_excerpt',
] as const;

/**
 * URL for the read-only delivery-history CSV export. Carries the applied
 * filters so the download matches the filtered view across all pages; the
 * page number is intentionally not forwarded because the export covers every
 * matching row (up to MAX_DELIVERY_EXPORT_ROWS).
 */
export function deliveriesExportHref(
  tenantSlug: string,
  query: DeliveryHistoryQuery,
): string {
  const params = new URLSearchParams();
  if (query.onlyDeleted) params.set('webhook', DELETED_WEBHOOK_FILTER);
  else if (query.webhookId) params.set('webhook', query.webhookId);
  if (query.outcome && query.outcome !== 'all') params.set('result', query.outcome);
  if (query.eventType) params.set('event', query.eventType);
  if (isValidDateOnly(query.from)) params.set('from', query.from);
  if (isValidDateOnly(query.to)) params.set('to', query.to);
  const queryString = params.toString();
  const base = `/api/${encodeURIComponent(tenantSlug)}/admin/webhooks/deliveries/export`;
  return queryString ? `${base}?${queryString}` : base;
}

/** CSV cell escaping with spreadsheet formula-injection neutralisation. */
function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/**
 * Render parsed delivery attempts as CSV. Only fields already shown in the
 * admin deliveries table are exported (plus a duration derived from the two
 * timestamps); request bodies, webhook URLs and secrets are never included.
 * Webhook URLs are deliberately excluded because they can carry tokens; only
 * the admin-entered description is used as the webhook name.
 */
export function buildDeliveriesCsv(
  deliveries: RecentWebhookDelivery[],
  webhooks?: Array<{ id?: unknown; description?: unknown; [key: string]: unknown }> | null,
): string {
  const names = new Map<string, string>();
  for (const webhook of webhooks ?? []) {
    if (!webhook || typeof webhook.id !== 'string') continue;
    names.set(
      webhook.id,
      typeof webhook.description === 'string' ? webhook.description : '',
    );
  }

  const lines = [DELIVERY_CSV_HEADERS.join(',')];
  for (const delivery of deliveries) {
    const isKnown = names.has(delivery.webhookId);
    const webhookName = isKnown ? names.get(delivery.webhookId) : 'Deleted webhook';
    const attemptedMs = new Date(delivery.attemptedAt).getTime();
    const completedMs = delivery.completedAt ? new Date(delivery.completedAt).getTime() : null;
    const durationMs =
      completedMs !== null && Number.isFinite(completedMs) && Number.isFinite(attemptedMs) && completedMs >= attemptedMs
        ? completedMs - attemptedMs
        : null;
    const values: Record<(typeof DELIVERY_CSV_HEADERS)[number], unknown> = {
      attempted_at: delivery.attemptedAt,
      completed_at: delivery.completedAt,
      event_type: delivery.eventType,
      webhook_id: delivery.webhookId,
      webhook_name: webhookName,
      result: deliveryOutcomeLabel(delivery),
      succeeded: delivery.succeeded,
      http_status: delivery.statusCode,
      duration_ms: durationMs,
      response_excerpt: delivery.responseExcerpt ?? '',
    };
    lines.push(DELIVERY_CSV_HEADERS.map((header) => csvCell(values[header])).join(','));
  }
  return lines.join('\n') + '\n';
}
