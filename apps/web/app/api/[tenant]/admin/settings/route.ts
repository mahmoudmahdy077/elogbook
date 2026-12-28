/**
 * Tenant admin general settings (institution profile).
 *
 *   GET — current institution display name and fixed slug
 *   PUT — rename the institution; the SECURITY DEFINER RPC updates the tenant
 *         and writes the before/after audit row in one transaction (fail
 *         closed on audit failure)
 *
 * Only the tenant's own admins/directors can read or write. The slug is the
 * stable URL/tenant identifier and is deliberately not editable here.
 */

import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { normalizeInstitutionName } from '@/lib/tenant/general-settings';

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
    .from('tenants')
    .select('name, slug')
    .eq('id', auth.profile.tenant_id)
    .single();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Tenant not found' }, { status: 500 });
  }
  return NextResponse.json({
    settings: {
      name: (data as { name: string }).name,
      slug: (data as { slug: string }).slug,
    },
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

  const { allowed, retryAfter } = await checkRateLimit(`tenant-settings:${preUser.id}`, 20);
  if (!allowed) return rateLimitResponse(retryAfter);

  const auth = await requireTenantAdmin(supabase, tenantSlug, TENANT_ROLES);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const record = body as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((k) => k !== 'name');
  if (unknownKeys.length > 0) {
    return NextResponse.json(
      { error: `disallowed setting(s): ${unknownKeys.join(', ')}` },
      { status: 400 },
    );
  }
  const normalized = normalizeInstitutionName(record.name);
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error }, { status: 400 });
  }

  // Read the current name (after the admin guard) so the RPC can reject a
  // concurrent rename with 409 while still doing the mutation and audit
  // atomically in one transaction.
  const admin = createServiceRoleClient();
  const { data: existing, error: readError } = await admin
    .from('tenants')
    .select('id, name, slug')
    .eq('id', auth.profile.tenant_id)
    .single();
  if (readError || !existing) {
    return NextResponse.json({ error: readError?.message ?? 'Tenant not found' }, { status: 500 });
  }
  const before = existing as { id: string; name: string; slug: string };

  if (before.name === normalized.value) {
    return NextResponse.json({
      success: true,
      unchanged: true,
      settings: { name: before.name, slug: before.slug },
    });
  }

  const { data: saved, error: rpcError } = await supabase.rpc('rename_tenant_institution', {
    p_name: normalized.value,
    p_expected_name: before.name,
    p_expectation_set: true,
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
    if (code === 'P0003') {
      return NextResponse.json(
        { error: 'Institution name changed since you loaded it. Reload and try again.' },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: rpcError.message || 'Could not update institution name' },
      { status: 500 },
    );
  }
  if (!saved || typeof saved !== 'object') {
    return NextResponse.json(
      { error: 'Institution update returned no record' },
      { status: 500 },
    );
  }
  const updated = saved as { name?: string; slug?: string; unchanged?: boolean };
  return NextResponse.json({
    success: true,
    ...(updated.unchanged ? { unchanged: true } : {}),
    settings: {
      name: updated.name ?? normalized.value,
      slug: updated.slug ?? before.slug,
    },
  });
}
