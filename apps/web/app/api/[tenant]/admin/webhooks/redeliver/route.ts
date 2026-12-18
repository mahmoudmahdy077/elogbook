import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { redeliverWebhookPayload } from '@/lib/webhooks';
import { parseRedeliverRequest, storedPayloadProblem } from '@/lib/webhooks/redelivery';
import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';

export const runtime = 'nodejs';

/**
 * Manually re-send a recorded webhook attempt. The stored request body is
 * re-sent unchanged with a fresh signature; a new attempt row is recorded so
 * the delivery history stays honest, and the admin action is audited.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) {
    return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  }

  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const { tenant: tenantSlug } = await params;

  const supabase = await createServerSupabase();
  const { data: { user: preUser } } = await supabase.auth.getUser();
  if (!preUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { allowed, retryAfter } = await checkRateLimit(`webhook-redeliver:${preUser.id}`, 10);
  if (!allowed) return rateLimitResponse(retryAfter);

  const auth = await requireTenantAdmin(supabase, tenantSlug);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const { profile } = auth;

  const { data: sub } = await supabase
    .from('subscriptions')
    .select('subscription_plans!inner(features)')
    .eq('tenant_id', profile.tenant_id)
    .eq('status', 'active')
    .maybeSingle();
  const features = (sub as { subscription_plans?: { features?: Record<string, unknown> } | null } | null)
    ?.subscription_plans?.features ?? null;
  if (!features?.webhooks) {
    return NextResponse.json({ error: 'Not available on your plan' }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const parsed = parseRedeliverRequest(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  const adminClient = createServiceRoleClient();
  const { data: delivery, error: deliveryError } = await adminClient
    .from('tenant_webhook_deliveries')
    .select('id, webhook_id, event_type, event_id, request_body')
    .eq('id', parsed.deliveryId)
    .eq('tenant_id', profile.tenant_id)
    .maybeSingle();

  if (deliveryError) {
    console.error('webhook redeliver delivery lookup error:', deliveryError.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
  if (!delivery) {
    return NextResponse.json({ error: 'Delivery not found' }, { status: 404 });
  }

  const payloadProblem = storedPayloadProblem(delivery);
  if (payloadProblem) {
    return NextResponse.json({ error: payloadProblem }, { status: 400 });
  }

  const { data: webhook, error: webhookError } = await adminClient
    .from('tenant_webhooks')
    .select('id, url, is_active')
    .eq('id', delivery.webhook_id)
    .eq('tenant_id', profile.tenant_id)
    .maybeSingle();

  if (webhookError) {
    console.error('webhook redeliver webhook lookup error:', webhookError.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
  if (!webhook) {
    return NextResponse.json({ error: 'Webhook not found' }, { status: 404 });
  }
  if (!webhook.is_active) {
    return NextResponse.json(
      { error: 'Webhook is disabled. Enable it before redelivering.' },
      { status: 409 },
    );
  }

  const { data: decryptedSecret, error: secretError } = await adminClient.rpc(
    'get_tenant_webhook_secret',
    { p_webhook_id: webhook.id },
  );
  if (secretError || typeof decryptedSecret !== 'string' || !decryptedSecret) {
    console.error('webhook redeliver secret read error:', webhook.id, secretError?.message);
    return NextResponse.json({ error: 'Signing secret unavailable' }, { status: 500 });
  }

  const startedAt = new Date().toISOString();
  const result = await redeliverWebhookPayload({
    url: webhook.url as string,
    secret: decryptedSecret,
    body: delivery.request_body as string,
    eventType: delivery.event_type as string,
    eventId: delivery.event_id as string,
  });
  const completedAt = new Date().toISOString();

  const { data: attempt, error: insertError } = await adminClient
    .from('tenant_webhook_deliveries')
    .insert({
      webhook_id: webhook.id,
      tenant_id: profile.tenant_id,
      event_type: delivery.event_type,
      event_id: delivery.event_id,
      status_code: result.status,
      request_body: (delivery.request_body as string).slice(0, 8000),
      response_body: result.body.slice(0, 8000),
      attempted_at: startedAt,
      completed_at: completedAt,
      succeeded: result.ok,
    })
    .select('id')
    .maybeSingle();
  if (insertError) {
    console.error('webhook redeliver attempt log error:', insertError.message);
  }

  if (!result.ok && attempt?.id) {
    await adminClient
      .from('webhook_retry_queue')
      .insert({
        delivery_id: attempt.id,
        next_attempt_at: new Date(Date.now() + 60000).toISOString(),
        attempt_count: 0,
        max_attempts: 3,
      })
      .maybeSingle();
  }

  await adminClient.from('audit_logs').insert({
    tenant_id: profile.tenant_id,
    user_id: preUser.id,
    action: 'webhook_redeliver',
    resource_type: 'tenant_webhooks',
    resource_id: webhook.id,
    changes: {
      delivery_id: delivery.id,
      event_type: delivery.event_type,
      succeeded: result.ok,
      status_code: result.status,
    },
  });

  return NextResponse.json({
    ok: result.ok,
    status: result.status,
    body: result.body.slice(0, 2000),
    attempt_id: attempt?.id ?? null,
  });
}
