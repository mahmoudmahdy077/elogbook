import 'server-only';

/**
 * GoTrue admin helpers for MFA factors.
 *
 * supabase-js does not expose factor administration, so these call the
 * documented GoTrue admin endpoints with the service-role key. Server-only:
 * the key must never reach a client bundle.
 */

function adminConfig(): { url: string; key: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase admin configuration is missing');
  return { url: url.replace(/\/$/, ''), key };
}

export async function listMfaFactors(userId: string): Promise<Array<{ id: string }>> {
  const { url, key } = adminConfig();
  const res = await fetch(`${url}/auth/v1/admin/users/${userId}/factors`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`list factors failed (${res.status})`);
  const body = (await res.json()) as { factors?: Array<{ id: string }> } | Array<{ id: string }>;
  return Array.isArray(body) ? body : (body.factors ?? []);
}

export async function deleteAllMfaFactors(userId: string): Promise<number> {
  const { url, key } = adminConfig();
  const factors = await listMfaFactors(userId);
  let removed = 0;
  for (const factor of factors) {
    const res = await fetch(`${url}/auth/v1/admin/users/${userId}/factors/${factor.id}`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`delete factor failed (${res.status})`);
    removed += 1;
  }
  return removed;
}
