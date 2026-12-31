import { createServerSupabase } from '@/lib/supabase/server';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { requireTenantAdmin } from '@/lib/supabase/require-admin';
import { NextResponse } from 'next/server';
import crypto from 'crypto';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf-8').digest('hex');
}

function generateToken(): string {
  return 'scim_' + crypto.randomBytes(32).toString('hex');
}

// Fields we expose in API responses (never the plain token_hash)
const TOKEN_LIST_FIELDS =
  'id, tenant_id, description, created_by, created_at, last_used_at, revoked_at';

type ScimSupabaseClient = Awaited<ReturnType<typeof createServerSupabase>>;

// ---------------------------------------------------------------------------
// Permission gate used by all handlers — now delegates to shared helper
// ---------------------------------------------------------------------------
async function authorize(
  slug: string,
  allowInstitutionAdmin = true,
): Promise<
  | {
      profile: { id: string; tenant_id: string; role: string };
      supabase: ScimSupabaseClient;
      error: null;
    }
  | { profile: null; supabase: null; error: NextResponse }
> {
  const supabase = await createServerSupabase();
  const allowed = allowInstitutionAdmin
    ? ['director', 'institution_admin', 'admin']
    : ['institution_admin', 'admin'];
  const result = await requireTenantAdmin(supabase, slug, allowed);
  if (!result.ok) {
    return {
      profile: null,
      supabase: null,
      error: NextResponse.json({ error: result.error }, { status: result.status }),
    };
  }
  const p = result.profile;
  return {
    profile: { id: p.id, tenant_id: p.tenant_id, role: p.role },
    supabase,
    error: null,
  };
}

// ---------------------------------------------------------------------------
// GET  — list SCIM tokens for the tenant (hash is never exposed)
// ---------------------------------------------------------------------------
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: tenantSlug } = await params;
  const auth = await authorize(tenantSlug, true);
  if (auth.error) return auth.error;

  // Plan gate: SCIM is Enterprise-only
  const supabase = await createServerSupabase();
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('subscription_plans!inner(features)')
    .eq('tenant_id', auth.profile.tenant_id)
    .eq('status', 'active')
    .maybeSingle();
  const features = (sub as { subscription_plans?: { features?: Record<string, unknown> } | null })?.subscription_plans?.features ?? null;
  if (!features?.scim) {
    return NextResponse.json({ error: 'Not available on your plan' }, { status: 503 });
  }

  const adminClient = createServiceRoleClient();
  const { data: tokens, error } = await adminClient
    .from('scim_tokens')
    .select(TOKEN_LIST_FIELDS)
    .eq('tenant_id', auth.profile.tenant_id)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('scim list error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // Determine the SCIM base URL for this tenant
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const scimUrl = supabaseUrl
    ? `${supabaseUrl}/functions/v1/scim/scim/v2`
    : '';

  return NextResponse.json({ tokens: tokens ?? [], scimUrl });
}

// ---------------------------------------------------------------------------
// POST  — generate a new SCIM token (plaintext shown once)
// ---------------------------------------------------------------------------
export async function POST(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
  if (contentLength > 64 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 });

  const { tenant: tenantSlug } = await params;
  const auth = await authorize(tenantSlug, false);
  if (auth.error) return auth.error;

  let body: { description?: unknown };
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    body = parsed as { description?: unknown };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') {
      return NextResponse.json({ error: 'Description must be text' }, { status: 400 });
    }
    const trimmed = body.description.trim();
    if (trimmed.length > 200) {
      return NextResponse.json({ error: 'Description must be 200 characters or fewer' }, { status: 400 });
    }
    description = trimmed || null;
  }

  const plaintext = generateToken();
  const tokenHash = hashToken(plaintext);

  const { data, error } = await auth.supabase.rpc('create_scim_token', {
    p_token_hash: tokenHash,
    p_description: description,
  });

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Token collision — please try again' }, { status: 409 });
    }
    if (error.code === '42501') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (error.code === '22023') {
      return NextResponse.json({ error: 'Invalid token request' }, { status: 400 });
    }
    if (error.code === 'P0002') {
      return NextResponse.json({ error: 'Tenant not found' }, { status: 404 });
    }
    console.error('scim create error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const token = (data as { token?: Record<string, unknown> } | null)?.token;
  if (!token) {
    console.error('scim create error: RPC returned no token');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  return NextResponse.json({ token, plaintext }, { status: 201 });
}

// ---------------------------------------------------------------------------
// DELETE  — revoke a SCIM token (soft-delete via revoked_at)
// ---------------------------------------------------------------------------
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: tenantSlug } = await params;
  const auth = await authorize(tenantSlug, false);
  if (auth.error) return auth.error;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Token id is required' }, { status: 400 });
  }

  const { data, error } = await auth.supabase.rpc('revoke_scim_token', {
    p_token_id: id,
  });

  if (error) {
    if (error.code === 'P0002' || error.code === '22P02') {
      return NextResponse.json({ error: 'Token not found' }, { status: 404 });
    }
    if (error.code === '42501') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (error.code === '22023') {
      return NextResponse.json({ error: 'Token id is required' }, { status: 400 });
    }
    console.error('scim revoke error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  if (!data) {
    console.error('scim revoke error: RPC returned no result');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
