import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';

export const runtime = 'nodejs';

const LIFECYCLE_STATUSES = ['active', 'suspended', 'archived'] as const;
const MAX_REASON_LENGTH = 300;

/**
 * Platform tenant lifecycle (T18). Suspend/reactivate/archive with
 * transactional platform audit and optimistic concurrency
 * (expectedUpdatedAt mismatch → 409).
 *
 * The SECURITY DEFINER RPC re-checks active platform-admin authority,
 * updates the tenant, and writes the platform_audit_logs row in one
 * transaction; an audit failure rolls the change back (fail closed).
 * Suspension takes effect in guarded routes immediately; row-level
 * enforcement across direct REST/RPC/Storage is T18-full work predicated
 * on the status column this ticket's migration adds.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  let body: { status?: string; reason?: string; expectedUpdatedAt?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const { status, reason, expectedUpdatedAt } = body;

  if (!status || !(LIFECYCLE_STATUSES as readonly string[]).includes(status)) {
    return NextResponse.json(
      { error: `status must be one of: ${LIFECYCLE_STATUSES.join(', ')}` },
      { status: 400 },
    );
  }

  if (reason !== undefined && typeof reason !== 'string') {
    return NextResponse.json({ error: 'reason must be a string' }, { status: 400 });
  }
  const cleanedReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanedReason.length > MAX_REASON_LENGTH) {
    return NextResponse.json(
      { error: `reason must be ${MAX_REASON_LENGTH} characters or fewer` },
      { status: 400 },
    );
  }

  if (expectedUpdatedAt !== undefined && typeof expectedUpdatedAt !== 'string') {
    return NextResponse.json(
      { error: 'expectedUpdatedAt must be an ISO timestamp' },
      { status: 400 },
    );
  }

  const { data: saved, error } = await supabase.rpc('set_tenant_lifecycle_status', {
    p_tenant_id: id,
    p_status: status,
    p_reason: cleanedReason || null,
    p_expected_updated_at: expectedUpdatedAt ?? null,
    p_expectation_set: expectedUpdatedAt !== undefined,
  });

  if (error) {
    const code = (error as { code?: string }).code;
    if (code === '42501') {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (code === '22023') {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (code === 'P0002') {
      return NextResponse.json({ error: 'Tenant not found' }, { status: 404 });
    }
    if (code === 'P0003') {
      return NextResponse.json(
        { error: 'Tenant changed since you loaded it; reload and retry' },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: error.message || 'Could not update tenant status' },
      { status: 500 },
    );
  }

  if (!saved || typeof saved !== 'object') {
    return NextResponse.json(
      { error: 'Tenant status update returned no record' },
      { status: 500 },
    );
  }

  const updated = saved as {
    status?: string;
    status_changed_at?: string | null;
    updated_at?: string | null;
  };
  return NextResponse.json({
    success: true,
    status: updated.status ?? status,
    statusChangedAt: updated.status_changed_at ?? null,
    updatedAt: updated.updated_at ?? null,
  });
}
