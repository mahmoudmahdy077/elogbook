/**
 * Tenant admin web module toggles.
 *
 *   GET — current module toggles for this institution (defaults: all enabled)
 *   PUT — update allowlisted module toggles; writes an audit row with before/after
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
import {
  mergeModuleFeatures,
  parseTenantModules,
  validateModuleUpdate,
} from '@/lib/tenant/modules';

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

  const admin = createServiceRoleClient();
  const { data: existing, error: readError } = await admin
    .from('tenant_settings')
    .select('features')
    .eq('tenant_id', auth.profile.tenant_id)
    .maybeSingle();
  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500 });
  }

  const currentFeatures = (existing as { features?: unknown } | null)?.features;
  const beforeModules = parseTenantModules(currentFeatures);
  const nextModules = parseTenantModules(
    mergeModuleFeatures(currentFeatures, validated.changes),
  );

  if (JSON.stringify(beforeModules) === JSON.stringify(nextModules)) {
    return NextResponse.json({ success: true, unchanged: true, modules: nextModules });
  }

  const nextFeatures = mergeModuleFeatures(currentFeatures, validated.changes);
  const { error: upsertError } = await admin
    .from('tenant_settings')
    .upsert(
      {
        tenant_id: auth.profile.tenant_id,
        features: nextFeatures,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'tenant_id' },
    );
  if (upsertError) {
    return NextResponse.json({ error: upsertError.message }, { status: 500 });
  }

  const { error: auditError } = await admin.from('audit_logs').insert({
    tenant_id: auth.profile.tenant_id,
    user_id: auth.user.id,
    action: 'tenant_modules_update',
    resource_type: 'tenant_settings',
    resource_id: auth.profile.tenant_id,
    changes: { before: { web_modules: beforeModules }, after: { web_modules: nextModules } },
  });
  if (auditError) {
    console.error('[tenant-modules] audit insert failed:', auditError.message);
  }

  return NextResponse.json({ success: true, modules: nextModules });
}
