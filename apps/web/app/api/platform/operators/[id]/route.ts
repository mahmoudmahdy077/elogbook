/**
 * Platform operator status changes (S5-L6): suspend, revoke or reactivate an
 * operator. Calls `set_platform_admin_status`, which requires an active
 * operator, refuses to remove the last active operator, and writes the audit
 * row in the same transaction.
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import {
  isPlatformOperatorStatus,
  isUuid,
  normalizeOperatorReason,
  rpcErrorMessage,
  rpcErrorStatus,
} from '@/lib/platform/operator-registry';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 16 * 1024;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (parseInt(request.headers.get('content-length') ?? '0', 10) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  }
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Operator id must be a valid UUID' }, { status: 400 });
  }

  const { allowed, retryAfter } = await checkRateLimit(`platform-operators:${platform.user.id}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!isPlatformOperatorStatus(body.status)) {
    return NextResponse.json(
      { error: 'status must be one of: active, suspended, revoked' },
      { status: 400 },
    );
  }
  const reason = normalizeOperatorReason(body.reason);
  if (!reason.ok) {
    return NextResponse.json({ error: 'reason must be 300 characters or fewer' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('set_platform_admin_status', {
    p_user_id: id,
    p_status: body.status,
    p_reason: reason.value,
  });
  if (error) {
    const message = rpcErrorMessage(error);
    return NextResponse.json({ error: message }, { status: rpcErrorStatus(message) });
  }

  return NextResponse.json({ success: true, operator: data });
}
