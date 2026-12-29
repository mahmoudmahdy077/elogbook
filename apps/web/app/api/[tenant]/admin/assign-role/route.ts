import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';

const VALID_ROLES = ['resident', 'supervisor', 'director', 'institution_admin', 'admin'];

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const { tenant: tenantSlug } = await params;

  const { allowed, retryAfter } = await checkRateLimit(`assign-role:${tenantSlug}`);
  if (!allowed) return rateLimitResponse(retryAfter);

  const supabase = await createServerSupabase();
  const _auth = await requireTenantAdmin(supabase, tenantSlug);
  if (!_auth.ok) {
    return NextResponse.json({ error: _auth.error }, { status: _auth.status });
  }
  const profile = _auth.profile;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const { user_id, role } = body as Record<string, unknown>;

  if (typeof user_id !== 'string' || !user_id || typeof role !== 'string' || !role) {
    return NextResponse.json({ error: 'user_id and role are required.' }, { status: 400 });
  }

  if (!VALID_ROLES.includes(role)) {
    return NextResponse.json({ error: 'Invalid role.' }, { status: 400 });
  }

  if (role === 'admin' && profile.role !== 'admin') {
    return NextResponse.json({ error: 'Only admins can assign the admin role.' }, { status: 403 });
  }

  // The SECURITY DEFINER RPC re-checks active tenant-admin authority, locks the
  // tenant and target profile, enforces the admin-destination and last-admin
  // guards, updates the role, and writes the before/after audit row in one
  // transaction (fail closed on audit failure).
  const { data: assigned, error: rpcError } = await supabase.rpc('assign_tenant_role', {
    p_profile_id: user_id,
    p_role: role,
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
      return NextResponse.json({ error: 'Target user not found.' }, { status: 404 });
    }
    if (code === 'P0003') {
      return NextResponse.json({ error: rpcError.message }, { status: 409 });
    }
    if (code === 'P0001') {
      return NextResponse.json({ error: rpcError.message }, { status: 400 });
    }
    return NextResponse.json({ error: rpcError.message || 'Could not assign role.' }, { status: 500 });
  }
  if (!assigned || typeof assigned !== 'object') {
    return NextResponse.json({ error: 'Role assignment returned no record' }, { status: 500 });
  }

  const result = assigned as {
    user_id?: string | null;
    role?: string;
    unchanged?: boolean;
  };

  // The profile row (and its auth_epoch trigger) is authoritative for
  // authorization; mirror the role into the JWT app_metadata for clients that
  // read it. The next token refresh picks it up.
  if (!result.unchanged && result.user_id) {
    try {
      const adminClient = createServiceRoleClient();
      const { error: metaError } = await adminClient.auth.admin.updateUserById(result.user_id, {
        app_metadata: { user_role: role },
      });
      if (metaError) {
        console.error('[assign-role] auth metadata sync failed:', metaError.message);
      }
    } catch (metaError) {
      console.error('[assign-role] auth metadata sync failed:', metaError);
    }
  }

  return NextResponse.json({
    success: true,
    ...(result.unchanged ? { unchanged: true } : {}),
  });
}
