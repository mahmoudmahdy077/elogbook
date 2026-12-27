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
 *
 * After GoTrue deletes the factors, `complete_platform_mfa_reset` (a SECURITY
 * DEFINER RPC) re-checks active platform-admin authority from auth.uid(),
 * bumps the epoch and writes the platform_audit_logs and tenant audit_logs
 * rows in one transaction (fail closed).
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

  let body: { reason?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 3) {
    return NextResponse.json({ error: 'A reason is required for the audit log' }, { status: 400 });
  }
  if (reason.length > 300) {
    return NextResponse.json({ error: 'Reason must be 300 characters or fewer' }, { status: 400 });
  }

  const { id } = await params;
  const admin = createServiceRoleClient();

  const { data: target } = await admin
    .from('profiles') // tenant-scope-exempt: platform operator reset by global profile id; expiry=2026-12-31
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

  const { data: completed, error: completeError } = await supabase.rpc('complete_platform_mfa_reset', {
    p_profile_id: target.id,
    p_factors_removed: removed,
    p_reason: reason,
  });

  if (completeError || !completed || typeof completed !== 'object') {
    if (completeError) {
      console.error('[platform/mfa-reset] epoch/audit completion failed:', completeError.message);
      const code = (completeError as { code?: string }).code;
      if (code === '42501') {
        return NextResponse.json({ error: completeError.message }, { status: 403 });
      }
      if (code === '22023') {
        return NextResponse.json({ error: completeError.message }, { status: 400 });
      }
      if (code === 'P0002') {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }
    }
    return NextResponse.json(
      { error: 'Factors removed but the sessions were not revoked' },
      { status: 500 },
    );
  }

  return NextResponse.json({
    success: true,
    factors_removed: removed,
    reenroll: true,
  });
}
