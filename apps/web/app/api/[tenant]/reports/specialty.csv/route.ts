import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { enforceSessionEpoch } from '@/lib/supabase/session-guard';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit-redis';
import { getClientIp } from '@/lib/client-ip';
import { escapeCsvCell } from '@/lib/csv';

export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const rl = await checkRateLimit(`csv-export:${ip}`, 10);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfter);

  const { searchParams } = new URL(request.url);
  const date_from = searchParams.get('date_from') || '';
  const date_to = searchParams.get('date_to') || '';
  const pathParts = request.nextUrl.pathname.split('/');
  const tenantSlug = pathParts[2];

  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const epochError = await enforceSessionEpoch(supabase, user);
  if (epochError) return epochError;

  const { data: profile } = await supabase
    .from('profiles')
    .select('tenant_id, role, tenants!inner(slug)')
    .eq('user_id', user.id)
    .single();

  if (!profile || !profile.tenants || (profile.tenants as unknown as { slug: string }).slug !== tenantSlug) {
    return NextResponse.json({ error: 'Invalid tenant' }, { status: 403 });
  }

  const REPORT_ROLES = ['supervisor', 'director', 'institution_admin', 'admin'];
  if (!REPORT_ROLES.includes(profile.role)) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
  }

  let query = supabase
    .from('case_entries')
    .select('case_templates!inner(specialty), status')
    .eq('tenant_id', profile.tenant_id)
    .is('deleted_at', null);

  if (date_from) query = query.gte('created_at', date_from);
  if (date_to) query = query.lte('created_at', date_to);

  const { data: entries, error } = await query.limit(1000);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const specialtyCounts: Record<string, number> = {};
  for (const e of (entries ?? [])) {
    const templates = e.case_templates as { specialty: string }[];
    const spec = templates[0]?.specialty ?? 'Unknown';
    specialtyCounts[spec] = (specialtyCounts[spec] || 0) + 1;
  }

  const csv = ['Specialty,Count', ...Object.entries(specialtyCounts).map(([s, c]) => [s, c].map(escapeCsvCell).join(','))].join('\n');

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv',
      'Content-Disposition': 'attachment; filename="specialty-distribution.csv"',
    },
  });
}