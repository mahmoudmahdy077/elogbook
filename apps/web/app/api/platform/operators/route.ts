/**
 * Platform operator registry API (S5-L6).
 *
 * Lists platform_admins and grants a user platform-operator authority.
 * Writes call `grant_platform_admin`, which requires an active operator via
 * auth.uid(), locks the registry and records a platform_audit_logs row in the
 * same transaction (fail closed).
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import {
  isUuid,
  normalizeOperatorReason,
  readPlatformOperators,
  rpcErrorMessage,
  rpcErrorStatus,
} from '@/lib/platform/operator-registry';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 16 * 1024;

export async function GET() {
  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }
  const admin = createServiceRoleClient();
  const result = await readPlatformOperators(admin);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ operators: result.operators });
}

export async function POST(request: Request) {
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

  const { allowed, retryAfter } = await checkRateLimit(`platform-operators:${platform.user.id}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!isUuid(body.user_id)) {
    return NextResponse.json({ error: 'user_id must be a valid UUID' }, { status: 400 });
  }
  const reason = normalizeOperatorReason(body.reason);
  if (!reason.ok) {
    return NextResponse.json({ error: 'reason must be 300 characters or fewer' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('grant_platform_admin', {
    p_user_id: body.user_id,
    p_reason: reason.value,
  });
  if (error) {
    const message = rpcErrorMessage(error);
    return NextResponse.json({ error: message }, { status: rpcErrorStatus(message) });
  }

  return NextResponse.json({ success: true, operator: data });
}
