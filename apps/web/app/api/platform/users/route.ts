/**
 * Platform user directory API (S1-L6). Read-only: lists profiles with tenant
 * display fields so platform operators can find the profile id required by
 * the existing audited POST /api/platform/users/[id]/mfa-reset route.
 */
import { NextResponse } from 'next/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { parsePlatformUserLimit, readPlatformUsers } from '@/lib/platform/user-directory';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const platform = await requirePlatformAdmin(await createServerSupabase());
  if (!platform.ok) {
    return NextResponse.json({ error: platform.error }, { status: platform.status });
  }
  const url = new URL(request.url);
  const limit = parsePlatformUserLimit(url.searchParams.get('limit'));
  const admin = createServiceRoleClient();
  const result = await readPlatformUsers(admin, { limit });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }
  return NextResponse.json({ users: result.users });
}
