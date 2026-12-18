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
