import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { testWebhookEndpoint } from '@/lib/webhooks';
import { redactUrl } from '@/lib/redact-url';
import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { tenantHasWebhooksPlan, WEBHOOKS_PLAN_ERROR } from '@/lib/webhooks/plan-gate';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const { tenant: tenantSlug } = await params;

  const supabase = await createServerSupabase();
  const { data: { user: _preUser } } = await supabase.auth.getUser();
  if (!_preUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { allowed, retryAfter } = await checkRateLimit(`webhook-test:${_preUser.id}`, 5);
  if (!allowed) return rateLimitResponse(retryAfter);

  const _auth = await requireTenantAdmin(supabase, tenantSlug);
  if (!_auth.ok) {
    return NextResponse.json({ error: _auth.error }, { status: _auth.status });
  }
  const profile = _auth.profile;

  if (!(await tenantHasWebhooksPlan(supabase, profile.tenant_id))) {
    return NextResponse.json({ error: WEBHOOKS_PLAN_ERROR }, { status: 503 });
  }

  let body: { webhook_id?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { webhook_id } = body;
  if (!webhook_id) {
    return NextResponse.json({ error: 'webhook_id is required' }, { status: 400 });
  }

  const adminClient = createServiceRoleClient();
  // Never select tenant_webhooks.secret directly: after encryption it holds the
  // placeholder 'encrypted' and the test delivery would be signed with the
  // wrong value. Resolve the tenant-scoped webhook first, then read the
  // decrypted signing secret through the service-role-only RPC.
  const { data: wh, error: whError } = await adminClient
    .from('tenant_webhooks')
    .select('url')
    .eq('id', webhook_id)
    .eq('tenant_id', profile.tenant_id)
    .single();

  if (whError || !wh) {
    return NextResponse.json({ error: 'Webhook not found' }, { status: 404 });
  }

  const { data: decryptedSecret, error: secretError } = await adminClient.rpc(
    'get_tenant_webhook_secret',
    { p_webhook_id: webhook_id },
  );
  if (secretError || typeof decryptedSecret !== 'string' || !decryptedSecret) {
    console.error('webhook test secret read error:', webhook_id, secretError?.message);
    return NextResponse.json({ error: 'Signing secret unavailable' }, { status: 500 });
  }

  const result = await testWebhookEndpoint(wh.url, decryptedSecret, profile.tenant_id);

  // Audit the attempt, but never the credential: webhook URLs commonly carry
  // the secret in the path (Slack/Discord/Teams), and audit_logs is readable
  // by every tenant admin and supervisor.
  await adminClient.from('audit_logs').insert({
    tenant_id: profile.tenant_id,
    user_id: _preUser.id,
    action: 'webhook_test',
    resource_type: 'tenant_webhooks',
    resource_id: webhook_id,
    changes: { host: redactUrl(wh.url) },
  });

  return NextResponse.json(result);
}
