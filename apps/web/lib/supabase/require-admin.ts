// ADMIN-001: shared tenant admin guard
import type { SupabaseClient } from '@supabase/supabase-js';
import { isTokenEpochCurrent } from './auth-epoch';

export async function requireTenantAdmin(
  supabase: SupabaseClient,
  tenantSlug: string,
  allowedRoles: string[] = ['institution_admin', 'admin'],
) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false as const, error: 'Unauthorized', status: 401 as const };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, user_id, role, status, auth_epoch, tenants!inner(slug,status)')
    .eq('user_id', user.id)
    .single();

  if (!profile) {
    return { ok: false as const, error: 'Profile not found', status: 403 as const };
  }

  // T04: account state precedes authorization. A suspended/deactivated/
  // pending account with a still-valid session must not operate. NULL or
  // missing status fails closed (the column defaults to 'active' but is
  // nullable, so absence proves nothing).
  if ((profile as { status?: string | null }).status !== 'active') {
    return { ok: false as const, error: 'Account is not active', status: 403 as const };
  }

  // A role/tenant/status change bumps auth_epoch; a token minted before it
  // carries the old claim and must not keep admin access.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!isTokenEpochCurrent(session?.access_token, profile as { auth_epoch?: number | null })) {
    try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* best effort */ }
    return { ok: false as const, error: 'Session is no longer valid', status: 401 as const };
  }

  const tenant = (profile as unknown as { tenants: unknown }).tenants as unknown as
    | { slug: string; status?: string | null }
    | { slug: string; status?: string | null }[];
  const tenantRow = Array.isArray(tenant) ? tenant[0] : tenant;
  const slug = tenantRow?.slug;
  if (slug !== tenantSlug) {
    return { ok: false as const, error: 'Tenant mismatch', status: 403 as const };
  }

  // T18: suspended/archived tenants are inoperative through guarded routes.
  // Direct REST/RPC/Storage row-level suspension is T18-full work; the
  // status column it will predicate on ships in this ticket's migration.
  if (tenantRow?.status != null && tenantRow.status !== 'active') {
    return { ok: false as const, error: `Tenant is ${tenantRow.status}`, status: 403 as const };
  }

  if (!allowedRoles.includes(profile.role)) {
    return { ok: false as const, error: 'Insufficient permissions', status: 403 as const };
  }

  return { ok: true as const, profile, user };
}
