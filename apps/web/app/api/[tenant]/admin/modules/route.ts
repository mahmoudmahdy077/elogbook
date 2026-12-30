/**
 * Tenant admin web module toggles.
 *
 *   GET — current module toggles for this institution (defaults: all enabled)
 *   PUT — update allowlisted module toggles; the SECURITY DEFINER RPC updates
 *         `tenant_settings.features.web_modules` and writes the before/after
 *         audit row in one transaction (fail closed on audit failure)
 *
 * Only the tenant's own admins/directors can read or write. Stored in
 * `tenant_settings.features.web_modules`; unrelated feature keys are preserved.
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { parseTenantModules, validateModuleUpdate } from '@/lib/tenant/modules';

export const runtime = 'nodejs';

const TENANT_ROLES = ['director', 'institution_admin', 'admin'];
const MAX_BODY_BYTES = 8 * 1024;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: tenantSlug } = await params;
  const supabase = await createServerSupabase();
  const auth = await requireTenantAdmin(supabase, tenantSlug, TENANT_ROLES);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const admin = createServiceRoleClient();
  const { data, error } = await admin
    .from('tenant_settings')
    .select('features')
    .eq('tenant_id', auth.profile.tenant_id)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({
    modules: parseTenantModules((data as { features?: unknown } | null)?.features),
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  if (parseInt(request.headers.get('content-length') ?? '0', 10) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Body too large' }, { status: 413 });
  }
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const { tenant: tenantSlug } = await params;
  const supabase = await createServerSupabase();
  const { data: { user: preUser } } = await supabase.auth.getUser();
  if (!preUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { allowed, retryAfter } = await checkRateLimit(`tenant-modules:${preUser.id}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  const auth = await requireTenantAdmin(supabase, tenantSlug, TENANT_ROLES);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const validated = validateModuleUpdate(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const { data: saved, error: rpcError } = await supabase.rpc('set_tenant_modules', {
    p_changes: validated.changes,
  });
  if (rpcError) {
    const code = (rpcError as { code?: string }).code;
    if (code === '42501') {
      return NextResponse.json({ error: rpcError.message }, { status: 403 });
    }
    if (code === '22023') {
      return NextResponse.json({ error: rpcError.message }, { status: 400 });
    }
    if (code === 'P0002') {
      return NextResponse.json({ error: 'Tenant not found' }, { status: 404 });
    }
    return NextResponse.json(
      { error: rpcError.message || 'Could not update module settings' },
      { status: 500 },
    );
  }
  if (!saved || typeof saved !== 'object') {
    return NextResponse.json(
      { error: 'Module update returned no record' },
      { status: 500 },
    );
  }

  const result = saved as { modules?: unknown; unchanged?: boolean };
  const modules = parseTenantModules({ web_modules: result.modules });
  return NextResponse.json({
    success: true,
    ...(result.unchanged ? { unchanged: true } : {}),
    modules,
  });
}
