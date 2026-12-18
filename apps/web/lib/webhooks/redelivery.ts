/**
 * Validation and header helpers for manually redelivering a recorded
 * webhook attempt. The stored request body is re-sent byte-for-byte so
 * the receiver can verify the fresh HMAC signature over the same payload.
 */
export const MAX_STORED_WEBHOOK_BODY = 8000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidDeliveryId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export type RedeliverRequestResult =
  | { ok: true; deliveryId: string }
  | { ok: false; error: string; status: 400 };

export function parseRedeliverRequest(body: unknown): RedeliverRequestResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'delivery_id must be a valid UUID', status: 400 };
  }
  const value = (body as Record<string, unknown>).delivery_id;
  if (!isValidDeliveryId(value)) {
    return { ok: false, error: 'delivery_id must be a valid UUID', status: 400 };
  }
  return { ok: true, deliveryId: value };
}

/**
 * Returns a human-readable reason when the stored attempt cannot be safely
 * redelivered, or null when it can. A stored body at the 8000-character cap
 * may have been truncated by the dispatch logger, so it is refused rather
 * than re-sent with a signature over a broken payload.
 */
export function storedPayloadProblem(row: {
  request_body?: unknown;
  event_type?: unknown;
  event_id?: unknown;
} | null | undefined): string | null {
  if (!row || typeof row.request_body !== 'string' || !row.request_body.trim()) {
    return 'This delivery has no stored request payload to redeliver.';
  }
  if (row.request_body.length >= MAX_STORED_WEBHOOK_BODY) {
    return 'The stored request payload was truncated in the delivery log and cannot be safely redelivered.';
  }
  if (typeof row.event_type !== 'string' || !row.event_type.trim()) {
    return 'This delivery has no recorded event type to redeliver.';
  }
  if (typeof row.event_id !== 'string' || !row.event_id.trim()) {
    return 'This delivery has no recorded event id to redeliver.';
  }
  return null;
}

export function buildRedeliveryHeaders(
  eventType: string,
  eventId: string,
  signature: string,
): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-E-Logbook-Event': eventType,
    'X-E-Logbook-Event-Id': eventId,
    'X-E-Logbook-Signature': `sha256=${signature}`,
    'User-Agent': 'E-Logbook-Webhook/1.0',
  };
}
