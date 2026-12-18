/**
 * Webhook dispatch helper
 *
 * Looks up active webhooks for the given tenant and event type, then
 * POSTs the payload to each matching URL. Records delivery attempts
 * in tenant_webhook_deliveries.
 *
 * This can be called from server-side code after case status changes
 * (submit, approve, reject, delete, etc.).
 *
 * In production, this replicates what the dispatch-webhook Supabase
 * edge function does, but from within the Next.js server runtime so
 * it can be called synchronously from API routes without needing the
 * edge function to be deployed and reachable.
 */

import { createServiceRoleClient } from '@/lib/supabase/admin';
import { assertSafeWebhookUrl, UnsafeWebhookUrlError } from '@/lib/webhook-url-guard';
import { buildRedeliveryHeaders } from '@/lib/webhooks/redelivery';

export interface WebhookEventPayload {
  tenant_id: string;
  event_type: WebhookEventType;
  event_id: string;
  data: Record<string, unknown>;
}

export type WebhookEventType =
  | 'case.created'
  | 'case.updated'
  | 'case.submitted'
  | 'case.approved'
  | 'case.rejected'
  | 'case.deleted';

/**
 * Dispatch a webhook event to all active webhooks for the tenant that
 * subscribe to this event type. Includes retry: failed deliveries are
 * recorded in the webhook_retry_queue for retry by application-level logic.
 *
 * @returns Array of dispatch results (webhook_id, ok, status)
 */
export async function dispatchWebhookEvent(
  payload: WebhookEventPayload,
): Promise<Array<{ webhook_id: string; ok: boolean; status: number }>> {
  const { tenant_id, event_type, event_id, data } = payload;

  if (!tenant_id || !event_type || !event_id) {
    console.warn('[webhooks] dispatchWebhookEvent: missing required fields', {
      tenant_id,
      event_type,
      event_id,
    });
    return [];
  }

  const supabase = createServiceRoleClient();

  // Look up active webhooks matching this tenant and event. The secret is not
  // read from here: the stored `secret` column is the placeholder 'encrypted'
  // once encryption is on, and the real value is decrypted by the service-role
  // RPC below.
  const { data: webhooks, error: listError } = await supabase
    .from('tenant_webhooks')
    .select('id, url, events')
    .eq('tenant_id', tenant_id)
    .eq('is_active', true);

  if (listError) {
    console.error('[webhooks] Failed to list webhooks:', listError.message);
    return [];
  }

  const matches = (webhooks ?? []).filter(
    (w) => Array.isArray(w.events) && w.events.includes(event_type),
  );

  if (matches.length === 0) {
    return [];
  }

  const body = JSON.stringify({ ...data, event_type, event_id, tenant_id });
  const results: Array<{ webhook_id: string; ok: boolean; status: number }> = [];

  for (const wh of matches) {
    const startedAt = new Date().toISOString();
    let status = 0;
    let respBody = '';
    let ok = false;

    try {
      // A stored URL is still attacker-influenced input: reject anything that
      // points back at the host's own network (SSRF) before dispatching.
      const target = await assertSafeWebhookUrl(wh.url, {
        requireHttps: process.env.NODE_ENV === 'production',
      });

      const { data: decryptedSecret, error: secretError } = await supabase.rpc(
        'get_tenant_webhook_secret',
        { p_webhook_id: wh.id },
      );
      if (secretError || typeof decryptedSecret !== 'string' || !decryptedSecret) {
        console.error('[webhooks] could not read the signing secret:', wh.id, secretError?.message);
        results.push({ webhook_id: wh.id, ok: false, status: 0 });
        continue;
      }

      // Compute HMAC-SHA256 signature over the exact body with the decrypted
      // tenant secret, so the receiver can verify the delivery.
      const signature = await computeHmacSha256(decryptedSecret, body);

      const res = await fetch(target.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-E-Logbook-Event': event_type,
          'X-E-Logbook-Event-Id': event_id,
          'X-E-Logbook-Signature': `sha256=${signature}`,
          'User-Agent': 'E-Logbook-Webhook/1.0',
        },
        body,
        // Do not follow redirects: a receiver could bounce us to an internal
        // address after the guard above has run.
        redirect: 'manual',
        // 5 second timeout per webhook
        signal: AbortSignal.timeout(5000),
      });

      status = res.status;
      respBody = await res.text().catch(() => '');
      ok = res.ok;
    } catch (err) {
      respBody = err instanceof Error ? err.message : String(err);
      if (err instanceof UnsafeWebhookUrlError) {
        console.warn('[webhooks] blocked unsafe webhook URL', wh.id, err.message);
      }
    }

    // Record delivery attempt
    const { data: delivery } = await supabase.from('tenant_webhook_deliveries').insert({
      webhook_id: wh.id,
      tenant_id,
      event_type,
      event_id,
      status_code: status,
      request_body: body.slice(0, 8000),
      response_body: respBody.slice(0, 8000),
      attempted_at: startedAt,
      completed_at: new Date().toISOString(),
      succeeded: ok,
    }).select('id').maybeSingle();

    // On failure: enqueue retry
    if (!ok && delivery) {
      await supabase.from('webhook_retry_queue').insert({
        delivery_id: delivery.id,
        next_attempt_at: new Date(Date.now() + 60000).toISOString(), // 1min first retry
        attempt_count: 0,
        max_attempts: 3,
      }).maybeSingle();
    }

    results.push({ webhook_id: wh.id, ok, status });
  }

  return results;
}

/**
 * Send a test payload to a specific webhook (used by the admin UI test button).
 * Returns the HTTP status and response body without recording a delivery log
 * (unless it succeeds, then a log is recorded for the audit trail).
 */
export async function testWebhookEndpoint(
  url: string,
  secret: string,
  tenantId: string,
): Promise<{ status: number; body: string; ok: boolean }> {
  const testPayload = {
    event_type: 'test.ping',
    event_id: crypto.randomUUID(),
    tenant_id: tenantId,
    data: {
      message: 'This is a test webhook from E-Logbook',
      timestamp: new Date().toISOString(),
    },
  };

  const body = JSON.stringify(testPayload);
  let status = 0;
  let respBody = '';
  let ok = false;

  try {
    const target = await assertSafeWebhookUrl(url, {
      requireHttps: process.env.NODE_ENV === 'production',
    });

    const signature = await computeHmacSha256(secret, body);

    const res = await fetch(target.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-E-Logbook-Event': 'test.ping',
        'X-E-Logbook-Event-Id': testPayload.event_id,
        'X-E-Logbook-Signature': `sha256=${signature}`,
        'User-Agent': 'E-Logbook-Webhook/1.0',
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });

    status = res.status;
    respBody = await res.text().catch(() => '');
    ok = res.ok;
  } catch (err) {
    respBody = err instanceof Error ? err.message : String(err);
  }

  return { status, body: respBody.slice(0, 2000), ok };
}

/**
 * Re-send an already-recorded request body to a webhook URL with a fresh
 * HMAC signature over the exact stored body.
 */
export async function redeliverWebhookPayload(input: {
  url: string;
  secret: string;
  body: string;
  eventType: string;
  eventId: string;
}): Promise<{ status: number; body: string; ok: boolean }> {
  let status = 0;
  let respBody = '';
  let ok = false;

  try {
    const target = await assertSafeWebhookUrl(input.url, {
      requireHttps: process.env.NODE_ENV === 'production',
    });
    const signature = await computeHmacSha256(input.secret, input.body);
    const res = await fetch(target.toString(), {
      method: 'POST',
      headers: buildRedeliveryHeaders(input.eventType, input.eventId, signature),
      body: input.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    status = res.status;
    respBody = await res.text().catch(() => '');
    ok = res.ok;
  } catch (err) {
    respBody = err instanceof Error ? err.message : String(err);
  }

  return { status, body: respBody.slice(0, 2000), ok };
}

async function computeHmacSha256(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
