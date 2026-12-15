import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { validateOrigin, defaultTrustedOrigins } from '@/lib/csrf';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';
import { NextResponse } from 'next/server';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const csrfError = validateOrigin(request, defaultTrustedOrigins(request));
  if (csrfError) return csrfError;

  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // CORE loop 6: this is an API route, so the tenant layout's getAuthContext
  // does not protect it. Run the same account-status/auth_epoch guard as the
  // other case APIs before any write.
  const epochError = await enforceSessionEpoch(supabase, user);
  if (epochError) return epochError;

  const { allowed, retryAfter } = await checkRateLimit(`request-verification:${user.id}:${id}`);
  if (!allowed) return rateLimitResponse(retryAfter);

  const { data: entry } = await supabase
    .from('case_entries')
    .select('id, tenant_id, resident_id, status, deleted_at')
    .eq('id', id)
    .single();

  if (!entry || (entry as { deleted_at?: string | null }).deleted_at) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (entry.status !== 'approved') {
    return NextResponse.json({ error: 'Only approved cases can request verification' }, { status: 400 });
  }

  // A verification request is a workflow act; a suspended/archived tenant is
  // refused here as well as on the case transitions.
  const { data: tenant } = await supabase
    .from('tenants')
    .select('status')
    .eq('id', (entry as { tenant_id: string }).tenant_id)
    .single();

  if (tenant && (tenant as { status?: string | null }).status != null && (tenant as { status?: string }).status !== 'active') {
    return NextResponse.json(
      { error: `Tenant is ${(tenant as { status?: string }).status}: case workflow is disabled` },
      { status: 403 },
    );
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, role, full_name')
    .eq('user_id', user.id)
    .single();

  if (!profile) return NextResponse.json({ error: 'Profile not found' }, { status: 403 });
  if (entry.resident_id !== profile.id) {
    return NextResponse.json({ error: 'You can only request verification for your own cases' }, { status: 403 });
  }

  // CORE loop 3 (G2): read the row set, not `.maybeSingle()`. An approved case
  // normally has at least one approval row (the decision itself), and a
  // multi-supervisor tenant has one per reviewer; `.maybeSingle()` returned an
  // error in that case, the route ignored it, and it inserted duplicate
  // verification rows. Any existing row means this case is not a fresh
  // verification candidate — the detail page hides the action on the same rule.
  const { data: existingRequests, error: existingError } = await supabase
    .from('approval_requests')
    .select('id')
    .eq('entry_id', id)
    .limit(1);

  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500 });
  }

  if (existingRequests && existingRequests.length > 0) {
    return NextResponse.json({ error: 'Verification already requested for this case' }, { status: 400 });
  }

  // A resident's RLS view of profiles is their own row, so this lookup found
  // nobody and the route always answered 400. The tenant id comes from the
  // RLS-checked entry above; the service role is scoped to that tenant and
  // the two approver roles.
  const admin = createServiceRoleClient();
  const { data: supervisors } = await admin
    .from('profiles')
    .select('id')
    .eq('tenant_id', entry.tenant_id)
    .in('role', ['supervisor', 'director'])
    .limit(50);

  if (!supervisors || supervisors.length === 0) {
    return NextResponse.json({ error: 'No supervisors or directors available for verification' }, { status: 400 });
  }

  const { error: insertError } = await supabase.from('approval_requests').insert(
    supervisors.map((s: { id: string }) => ({
      tenant_id: entry.tenant_id,
      entry_id: id,
      supervisor_id: s.id,
      status: 'pending',
      comment: `Verification requested by ${profile.full_name || 'resident'}`,
    }))
  );

  if (insertError) {
    return NextResponse.json({ error: insertError.message }, { status: 500 });
  }

  return NextResponse.json({ success: true, message: 'Verification request sent to supervisors' });
}
