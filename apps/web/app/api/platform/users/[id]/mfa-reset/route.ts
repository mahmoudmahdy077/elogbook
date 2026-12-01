import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { deleteAllMfaFactors } from '@/lib/supabase/mfa-admin';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';

/**
 * POST /api/platform/users/[id]/mfa-reset
 *
 * Audited platform-operator reset for a user who lost their authenticator.
 * Removes every TOTP factor and bumps the auth epoch, so the user must sign in
 * and enroll again. It never issues a bypass or a temporary exemption.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  let body: { reason?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const reason = (body.reason ?? '').trim().slice(0, 300);
  if (reason.length < 3) {
    return NextResponse.json({ error: 'A reason is required for the audit log' }, { status: 400 });
  }

  const { id } = await params;
  const admin = createServiceRoleClient();

  // tenant-scope-exempt: platform operator resets a user by global profile id; registry authority; expiry=2026-12-31
  const { data: target } = await admin
    .from('profiles')
    .select('id, user_id, tenant_id, role')
    .eq('id', id)
    .maybeSingle();

  if (!target) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  let removed = 0;
  try {
    removed = await deleteAllMfaFactors(target.user_id);
  } catch (error) {
    console.error('[platform/mfa-reset] factor removal failed:', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: 'Could not remove the factors' }, { status: 502 });
  }

  const { error: bumpError } = await admin.rpc('bump_auth_epoch', { p_user_id: target.user_id });
  if (bumpError) {
    console.error('[platform/mfa-reset] epoch bump failed:', bumpError.message);
    return NextResponse.json({ error: 'Factors removed but the sessions were not revoked' }, { status: 500 });
  }

  await admin.from('audit_logs').insert({
    tenant_id: target.tenant_id,
    user_id: platform.user.id,
    action: 'mfa_factor_reset',
    resource_type: 'profiles',
    resource_id: target.id,
    changes: { reason, factors_removed: removed, target_role: target.role },
  });

  return NextResponse.json({ success: true, factors_removed: removed, reenroll: true });
}
