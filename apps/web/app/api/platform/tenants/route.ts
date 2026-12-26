import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';

export const runtime = 'nodejs';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SLUGS = new Set([
  'global-community',
  'platform',
  'api',
  'auth',
  'setup',
  'update',
  'admin',
  'login',
  'signup',
  'pricing',
  'contact',
  'dashboard',
  'mfa',
  'onboarding',
]);

/**
 * POST /api/platform/tenants
 *
 * Creates an empty tenant atomically with its platform audit entry through
 * the `create_platform_tenant` RPC (the RPC re-checks active platform-admin
 * authority from auth.uid()). The first administrator is invited from
 * /[tenant]/invites (as supervisor, then promoted after MFA enrolment —
 * trg_enforce_mfa blocks director+ profiles without a verified factor).
 */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const platform = await requirePlatformAdmin(supabase);
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }

  let body: { name?: string; slug?: string; tenant_type?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = (body.name ?? '').trim().slice(0, 120);
  const slug = (body.slug ?? '').trim().toLowerCase().slice(0, 60);
  const tenantType = body.tenant_type === 'individual' ? 'individual' : 'institution';

  if (name.length < 2) {
    return NextResponse.json({ error: 'Name must be at least 2 characters.' }, { status: 400 });
  }
  if (!SLUG_RE.test(slug) || slug.length < 2) {
    return NextResponse.json(
      { error: 'Slug must be lowercase letters, numbers and single hyphens.' },
      { status: 400 },
    );
  }
  if (RESERVED_SLUGS.has(slug)) {
    return NextResponse.json({ error: 'That slug is reserved.' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('create_platform_tenant', {
    p_name: name,
    p_slug: slug,
    p_tenant_type: tenantType,
  });

  if (error || !data) {
    const code = (error as { code?: string } | null)?.code;
    if (code === '42501') {
      return NextResponse.json({ error: 'Platform access required' }, { status: 403 });
    }
    if (code === '22023') {
      return NextResponse.json(
        { error: (error as { message?: string } | null)?.message ?? 'Invalid tenant details.' },
        { status: 400 },
      );
    }
    if (code === '23505') {
      return NextResponse.json({ error: 'That slug is already taken.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Could not create the tenant.' }, { status: 500 });
  }

  return NextResponse.json({ success: true, tenant: data });
}
