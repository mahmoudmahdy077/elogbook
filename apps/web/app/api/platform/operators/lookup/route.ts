/**
 * Platform operator email lookup API (S5-L16).
 *
 * Read-only helper for the /platform operator console: an active platform
 * operator supplies an exact email address and gets back the minimal profile
 * fields (user id, name, role, status, tenant, whether a profile exists) needed
 * to call the existing audited POST /api/platform/operators grant. The
 * SECURITY DEFINER RPC checks active-operator authority from auth.uid(); the
 * lookup itself writes nothing and is rate limited per operator.
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import {
  normalizeOperatorEmail,
  parsePlatformUserLookup,
  rpcErrorMessage,
  rpcErrorStatus,
} from '@/lib/platform/operator-registry';

export const runtime = 'nodejs';

const LOOKUP_RATE_LIMIT_PER_MINUTE = 30;

export async function GET(request: Request) {
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  const { allowed, retryAfter } = await checkRateLimit(
    `platform-operator-lookup:${platform.user.id}`,
    LOOKUP_RATE_LIMIT_PER_MINUTE,
  );
  if (!allowed) return rateLimitResponse(retryAfter);

  const url = new URL(request.url);
  const email = normalizeOperatorEmail(url.searchParams.get('email'));
  if (!email.ok) {
    return NextResponse.json({ error: email.error }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('lookup_platform_user_by_email', {
    p_email: email.value,
  });
  if (error) {
    const message = rpcErrorMessage(error);
    return NextResponse.json({ error: message }, { status: rpcErrorStatus(message) });
  }
  if (data === null || data === undefined) {
    return NextResponse.json({ error: 'No user found with that email' }, { status: 404 });
  }

  const user = parsePlatformUserLookup(data);
  if (!user) {
    return NextResponse.json({ error: 'Unexpected lookup response' }, { status: 500 });
  }
  return NextResponse.json({ user });
}
