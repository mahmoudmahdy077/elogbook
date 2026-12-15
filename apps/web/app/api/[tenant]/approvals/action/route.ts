import { createServerSupabase } from '@/lib/supabase/server';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';
import { NextResponse, after } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { getClientIp } from '@/lib/client-ip';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { dispatchWebhookEvent } from '@/lib/webhooks';
import { notifyCaseApproval } from '@/lib/notifications';

const ALLOWED_ROLES = ['supervisor', 'director', 'institution_admin', 'admin'];

/**
 * P1.4 + P1.5: API route for approval actions (approve/reject) with
 * rate limiting (20 req/min per IP) and CSRF origin validation.
 *
 * The old ApprovalActions component called supabase.rpc() directly from
 * the client. This route adds server-side enforcement so the RPC is
 * only invoked after auth, CSRF, and rate-limit checks pass.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  // ---- CSRF check ----
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  // ---- Rate limit by IP (20 req/min) ----
  const ip = getClientIp(request);

  const { allowed, retryAfter } = await checkRateLimit(`approve-action:${ip}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  // ---- Auth ----
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const epochError = await enforceSessionEpoch(supabase, user);
  if (epochError) return epochError;

  // ---- Get caller's profile + tenant ----
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, full_name, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile) {
    return NextResponse.json({ error: 'Profile not found' }, { status: 403 });
  }

  const tenant = profile.tenants as unknown as { slug: string };
  const { tenant: tenantSlug } = await params;

  // ---- P1.6: Tenant-slug URL validation ----
  if (tenant.slug !== tenantSlug) {
    return NextResponse.json({ error: 'Tenant mismatch' }, { status: 403 });
  }

  // ---- Role check ----
  if (!ALLOWED_ROLES.includes(profile.role)) {
    return NextResponse.json(
      { error: 'Only supervisors and directors can perform approval actions' },
      { status: 403 },
    );
  }

  // ---- Parse body ----
  let body: { action?: string; entry_id?: string; comment?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { action, entry_id, comment } = body;

  if (!action || !entry_id) {
    return NextResponse.json(
      { error: 'action and entry_id are required' },
      { status: 400 },
    );
  }

  if (action !== 'approve' && action !== 'reject') {
    return NextResponse.json(
      { error: 'action must be "approve" or "reject"' },
      { status: 400 },
    );
  }

  // ---- Ensure the entry belongs to the same tenant ----
  const { data: entry } = await supabase
    .from('case_entries')
    .select('id, tenant_id, resident_id, status, deleted_at')
    .eq('id', entry_id)
    .single();

  if (!entry || (entry as { deleted_at?: string | null }).deleted_at) {
    return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  }

  if (entry.tenant_id !== profile.tenant_id) {
    return NextResponse.json({ error: 'Entry does not belong to your tenant' }, { status: 403 });
  }

  // ---- Call the Supabase RPC ----
  const rpcName = action === 'approve' ? 'approve_case' : 'reject_case';
  const { data: rpcData, error: rpcError } = await supabase.rpc(rpcName, {
    p_entry_id: entry_id,
    p_supervisor_id: user.id,
    p_comment: comment || null,
  });

  if (rpcError) {
    // CORE loop 5: a suspended/archived tenant is refused by the database
    // guard; that is an authorization answer, not a server fault.
    if (/tenant is .*(suspended|archived|not active)/i.test(rpcError.message ?? '')) {
      return NextResponse.json(
        { error: rpcError.message, code: 'tenant_inactive' },
        { status: 403 },
      );
    }
    return NextResponse.json(
      { error: rpcError.message || 'Failed to process approval action' },
      { status: 500 },
    );
  }

  // CORE loop 3: the decision RPCs report a refused decision in the JSON body
  // (they do not raise for already_reviewed/forbidden). Without this the route
  // answered 200, notified the resident and fired the webhook for a decision
  // the database never made — the concurrent-decision case in particular.
  const outcome = (rpcData ?? {}) as {
    error?: string;
    code?: string;
    current_status?: string;
    success?: boolean;
  };
  if (outcome.code === 'already_reviewed') {
    return NextResponse.json(
      {
        error: outcome.error ?? 'Case already reviewed',
        code: 'already_reviewed',
        current_status: outcome.current_status ?? null,
      },
      { status: 409 },
    );
  }
  if (outcome.code === 'forbidden') {
    return NextResponse.json(
      { error: outcome.error ?? 'Not allowed to review this case', code: 'forbidden' },
      { status: 403 },
    );
  }
  if (outcome.code === 'not_found') {
    return NextResponse.json(
      { error: outcome.error ?? 'Entry not found', code: 'not_found' },
      { status: 404 },
    );
  }
  if (outcome.error) {
    return NextResponse.json(
      { error: outcome.error, code: outcome.code ?? 'error' },
      { status: 400 },
    );
  }

  // Insert notification for resident
  const approved = action === 'approve';
  await supabase.from('notifications').insert({
    tenant_id: profile.tenant_id,
    user_id: entry.resident_id,
    type: 'approval',
    title: `Case ${approved ? 'approved' : 'rejected'}`,
    body: comment || null,
    link: `/${tenantSlug}/cases/${entry_id}`,
  }).maybeSingle();

  // Fire webhook event after successful approval/rejection.
  // `after()` guarantees post-response execution on serverless — a bare
  // fire-and-forget promise here gets frozen when the response returns,
  // which silently killed webhook deliveries in production.
  after(async () => {
    try {
      await dispatchWebhookEvent({
        tenant_id: profile.tenant_id,
        event_type: action === 'approve' ? 'case.approved' : 'case.rejected',
        event_id: entry_id,
        data: { entry_id, comment: comment || null, acted_by: user.id },
      });
    } catch (err) {
      console.error('[webhooks] Approval dispatch error:', err);
    }
  });

  // Push notification to the resident (fire-and-forget; failures are logged).
  after(() =>
    notifyCaseApproval(entry_id, entry.resident_id, approved ? 'approved' : 'rejected', profile.full_name)
      .catch((err) => console.error('[push] approval push failed:', err))
  );

  return NextResponse.json({ success: true, action });
}
