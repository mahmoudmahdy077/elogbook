import { createServerSupabase } from '@/lib/supabase/server';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';
import { NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * UX2-018: PHI reveal endpoint for case detail.
 *
 * The case detail page renders patient_mrn / patient_dob MASKED ONLY — the
 * full values are never included in the RSC payload. This endpoint returns
 * them on explicit user request. Raw columns are not readable by
 * authenticated directly (20261215010000_f4_phi_column_lockdown.sql), so the
 * reveal goes through public.reveal_case_phi(), a SECURITY DEFINER RPC that
 * enforces tenant/owner/supervisor+ visibility and writes the immutable
 * `phi_view` audit-log row in the same transaction before returning PHI.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const { tenant: tenantSlug, id } = await params;

  const supabase = await createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const epochError = await enforceSessionEpoch(supabase, user);
  if (epochError) return epochError;

  const { allowed, retryAfter } = await checkRateLimit(`phi-reveal:${user.id}`);
  if (!allowed) return rateLimitResponse(retryAfter);

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile) {
    return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
  }

  const tenant = profile.tenants as unknown as { slug: string };
  if (tenant.slug !== tenantSlug) {
    return NextResponse.json({ error: 'Tenant mismatch' }, { status: 403 });
  }

  const { data: phi, error: phiError } = await supabase.rpc('reveal_case_phi', {
    p_case_id: id,
  });

  if (phiError) {
    return NextResponse.json({ error: 'Failed to record audit' }, { status: 500 });
  }

  if (!phi) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const entry = phi as {
    is_deidentified?: boolean;
    patient_mrn?: string | null;
    patient_dob?: string | null;
    revealed?: boolean;
  };

  if (!entry.revealed || entry.is_deidentified) {
    return NextResponse.json({ mrn: null, dob: null, revealed: false });
  }

  return NextResponse.json({
    mrn: entry.patient_mrn ?? null,
    dob: entry.patient_dob ?? null,
    revealed: true,
  });
}
