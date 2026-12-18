/**
 * Platform-wide web module switches (S5-L14).
 *
 *   GET  — current platform flags (defaults: every module enabled)
 *   POST — enable/disable one allowlisted module; calls
 *          `set_platform_web_feature_flag`, which re-checks active platform
 *          admin authority and writes the audit row in the same transaction.
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import {
  platformFeatureFlagItems,
  readPlatformWebFeatureFlags,
  validatePlatformFeatureFlagUpdate,
} from '@/lib/platform/web-feature-flags';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 8 * 1024;

export async function GET() {
  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }
  const admin = createServiceRoleClient();
  const result = await readPlatformWebFeatureFlags(admin);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ flags: platformFeatureFlagItems(result.flags) });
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

  const { allowed, retryAfter } = await checkRateLimit(`platform-feature-flags:${platform.user.id}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const validated = validatePlatformFeatureFlagUpdate(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('set_platform_web_feature_flag', {
    p_module_key: validated.value.module_key,
    p_enabled: validated.value.enabled,
    p_reason: validated.value.reason,
  });
  if (error) {
    const message = error.message || 'Could not update the module switch';
    const status = message.includes('active platform administrator required') ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }

  return NextResponse.json({
    flag: {
      module_key: validated.value.module_key,
      enabled: validated.value.enabled,
    },
    result: data,
  });
}
