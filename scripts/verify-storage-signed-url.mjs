#!/usr/bin/env node
/**
 * Loop 8 residual 3 — prove at the HTTP layer that the storage API refuses to
 * mint a signed URL for a path outside the caller's tenant.
 *
 * p2_32 proves the storage.objects SELECT predicate; this script exercises the
 * real Storage API (createSignedUrl) with two real user JWTs, because that is
 * the path a client actually uses. It expects a local Supabase stack
 * (`supabase start`) and reads API_URL / ANON_KEY / SERVICE_ROLE_KEY from
 * `supabase status -o env`.
 *
 * A green run means: A can sign their own tenant object, A gets a non-2xx for
 * B's object, and no signed URL is returned for B.
 */

import { randomBytes } from 'node:crypto';

const base = (process.env.API_URL || process.env.SUPABASE_URL || 'http://127.0.0.1:54321').replace(/\/$/, '');
const serviceKey = process.env.SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.ANON_KEY || process.env.SUPABASE_ANON_KEY;

if (!serviceKey || !anonKey) {
  console.error('FAIL: API_URL, ANON_KEY and SERVICE_ROLE_KEY are required (see supabase status -o env).');
  process.exit(2);
}

const run = `${Date.now()}-${randomBytes(3).toString('hex')}`;
const emailA = `loop8-storage-a-${run}@example.com`;
const emailB = `loop8-storage-b-${run}@example.com`;
const userPassword = randomBytes(18).toString('hex');
const slugA = `loop8-a-${run}`;
const slugB = `loop8-b-${run}`;
const created = { users: [], tenants: [], profiles: [], objects: [], cases: [], templates: [] };

function fail(message, extra) {
  console.error(`FAIL: ${message}`);
  if (extra !== undefined) console.error(JSON.stringify(extra, null, 2));
  process.exit(1);
}

async function call(path, { method = 'GET', key = serviceKey, token, body, raw, headers = {} } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      apikey: key,
      ...(token ? { Authorization: `Bearer ${token}` } : key === serviceKey ? { Authorization: `Bearer ${key}` } : {}),
      ...(raw ? { 'Content-Type': headers['Content-Type'] || 'application/octet-stream' } : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { ok: res.ok, status: res.status, json, text };
}

async function createUser(email, appMetadata) {
  const r = await call('/auth/v1/admin/users', {
    method: 'POST',
    body: { email, password: userPassword, email_confirm: true, app_metadata: appMetadata },
  });
  if (!r.ok) fail(`could not create user ${email}`, r);
  created.users.push(r.json.id);
  return r.json;
}

async function createTenant(name, slug) {
  const r = await call('/rest/v1/tenants', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: { name, slug, tenant_type: 'institution', mrn_hash_salt: randomBytes(32).toString('hex') },
  });
  if (!r.ok) fail(`could not create tenant ${slug}`, r);
  const tenant = Array.isArray(r.json) ? r.json[0] : r.json;
  created.tenants.push(tenant.id);
  return tenant;
}

async function ensureProfile(tenantId, userId, name) {
  // A signup trigger already creates the profiles row; move it into the test
  // tenant instead of inserting a duplicate.
  const patch = await call(`/rest/v1/profiles?user_id=eq.${userId}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: { tenant_id: tenantId, role: 'resident', full_name: name, status: 'active' },
  });
  const patched = patch.ok && Array.isArray(patch.json) ? patch.json[0] : null;
  if (patched?.id) {
    created.profiles.push(patched.id);
    return patched;
  }
  const r = await call('/rest/v1/profiles', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: { tenant_id: tenantId, user_id: userId, role: 'resident', full_name: name, status: 'active' },
  });
  if (!r.ok) fail(`could not create profile for ${name}`, r);
  const profile = Array.isArray(r.json) ? r.json[0] : r.json;
  created.profiles.push(profile.id);
  return profile;
}

async function upload(path, contents) {
  const r = await call(`/storage/v1/object/case-attachments/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    raw: contents,
    headers: { 'Content-Type': 'application/pdf' },
  });
  if (!r.ok) fail(`could not upload ${path}`, r);
  created.objects.push(path);
}

try {
  const tenantA = await createTenant('Loop8 Storage A', slugA);
  const tenantB = await createTenant('Loop8 Storage B', slugB);

  // The storage policy derives the tenant from app_metadata, so the tenant
  // must exist before the user JWT is minted.
  const userA = await createUser(emailA, { tenant_id: tenantA.id, user_role: 'resident' });
  await createUser(emailB, { tenant_id: tenantB.id, user_role: 'resident' });
  const profileA = await ensureProfile(tenantA.id, userA.id, 'Loop8 Storage A');

  // The storage SELECT policy scopes residents by the case id in folder 2,
  // so the positive control needs a real case owned by A.
  const template = await call('/rest/v1/case_templates', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: { tenant_id: tenantA.id, specialty: 'surgery', name: `Loop8 T ${run}`, fields: [] },
  });
  if (!template.ok) fail('could not create template', template);
  const templateId = (Array.isArray(template.json) ? template.json[0] : template.json).id;
  created.templates.push(templateId);

  const entry = await call('/rest/v1/case_entries', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: {
      tenant_id: tenantA.id,
      resident_id: profileA.id,
      template_id: templateId,
      case_date: '2026-12-01',
      status: 'draft',
      is_deidentified: true,
    },
  });
  if (!entry.ok) fail('could not create case', entry);
  const caseId = (Array.isArray(entry.json) ? entry.json[0] : entry.json).id;
  created.cases.push(caseId);

  const ownPath = `${slugA}/${caseId}/own.pdf`;
  const foreignPath = `${slugB}/00000000-0000-0000-0000-00000000d699/secret.pdf`;
  await upload(ownPath, Buffer.from('%PDF-1.4 loop8 own'));
  await upload(foreignPath, Buffer.from('%PDF-1.4 loop8 foreign'));

  const signIn = await call('/auth/v1/token?grant_type=password', {
    method: 'POST',
    key: anonKey,
    body: { email: emailA, password: userPassword },
  });
  if (!signIn.ok) fail('tenant A user could not sign in', signIn);
  const tokenA = signIn.json.access_token;

  const signOwn = await call(`/storage/v1/object/sign/case-attachments/${ownPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    key: anonKey,
    token: tokenA,
    body: { expiresIn: 60 },
  });
  if (!signOwn.ok || !(signOwn.json?.signedURL || signOwn.json?.signedUrl)) {
    fail('control failed: tenant A cannot sign its own object', signOwn);
  }

  const signForeign = await call(`/storage/v1/object/sign/case-attachments/${foreignPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    key: anonKey,
    token: tokenA,
    body: { expiresIn: 60 },
  });

  if (signForeign.ok || signForeign.json?.signedURL || signForeign.json?.signedUrl) {
    fail('tenant A minted a signed URL for a tenant B object', signForeign);
  }

  console.log(`PASS: own signed URL ok; tenant B path refused with HTTP ${signForeign.status}.`);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err), err);
} finally {
  for (const path of created.objects) {
    await call(`/storage/v1/object/case-attachments/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE' }).catch(() => {});
  }
  for (const id of created.cases) await call(`/rest/v1/case_entries?id=eq.${id}`, { method: 'DELETE' }).catch(() => {});
  for (const id of created.templates) await call(`/rest/v1/case_templates?id=eq.${id}`, { method: 'DELETE' }).catch(() => {});
  for (const id of created.profiles) await call(`/rest/v1/profiles?id=eq.${id}`, { method: 'DELETE' }).catch(() => {});
  for (const id of created.tenants) await call(`/rest/v1/tenants?id=eq.${id}`, { method: 'DELETE' }).catch(() => {});
  for (const id of created.users) await call(`/auth/v1/admin/users/${id}`, { method: 'DELETE' }).catch(() => {});
}
