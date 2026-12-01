import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isTokenEpochCurrent } from './auth-epoch';

/**
 * Shared session guard for cookie-authenticated API routes.
 *
 * `supabase.auth.getUser()` validates the signature and expiry but returns the
 * *current* user row, so a token minted before a role/tenant/status change
 * still looks fresh. This guard adds the three checks every route needs:
 *
 *   1. the profile row exists (a deleted member's token is rejected),
 *   2. the account status is active,
 *   3. the access-token payload's auth_epoch matches profiles.auth_epoch.
 *
 * On a stale session the local cookies are cleared and the route answers 401.
 * Call it right after a route has resolved `user`.
 */
export async function enforceSessionEpoch(
  supabase: SupabaseClient,
  user: { id: string },
): Promise<NextResponse | null> {
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, tenant_id, role, status, auth_epoch')
    .eq('user_id', user.id)
    .maybeSingle();

  if (!profile) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    return NextResponse.json({ error: 'Session is no longer valid' }, { status: 401 });
  }

  if ((profile as { status?: string | null }).status !== 'active') {
    return NextResponse.json({ error: 'Account is not active' }, { status: 403 });
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!isTokenEpochCurrent(session?.access_token, profile)) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    return NextResponse.json({ error: 'Session is no longer valid' }, { status: 401 });
  }

  return null;
}
