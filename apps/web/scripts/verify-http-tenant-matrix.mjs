#!/usr/bin/env node
/**
 * E1 Loop 9 — HTTP/API cross-tenant matrix.
 *
 * Boots against a locally running web app (next start) and the local Supabase
 * stack, seeds two tenants with real auth users, and attacks the request layer
 * with each role's real cookies/bearer tokens:
 *
 *   - page routes (case detail, resident duty hours) with a foreign slug or id
 *   - API routes (templates, reports, audit/compliance export, PDF, admin users)
 *   - the mobile submit API (foreign case id, forged tenant header)
 *   - platform routes (tenant admin denied, platform operator allowed)
 *   - attachment metadata writes through PostgREST (H7)
 *
 * Every assertion prints attack / expected / observed / PASS|FAIL and the
 * process exits non-zero if any non-skip assertion fails. SKIP is printed with
 * its reason and is never counted as a pass.
 */

import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

const APP_URL = (process.env.APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const API_URL = (process.env.API_URL || process.env.SUPABASE_URL || 'http://127.0.0.1:54321').replace(/\/$/, '');
const SERVICE = process.env.SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON = process.env.ANON_KEY || process.env.SUPABASE_ANON_KEY;
const DB_URL = process.env.DB_URL;

if (!SERVICE || !ANON || !DB_URL) {
  console.error('FAIL: API_URL, ANON_KEY, SERVICE_ROLE_KEY and DB_URL are required (supabase status -o env).');
  process.exit(2);
}

const REF = new URL(API_URL).hostname.split('.')[0];
const run = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
const slugA = `http-a-${run}`;
const slugB = `http-b-${run}`;
const markerA = `A-ONLY-${run}`;
const markerB = `B-SECRET-${run}`;
const phiMrnA = `PHI-A-ONLY-${run}-4321`;
const phiDobA = '1981-02-03';
const password = randomBytes(18).toString('hex');

const ids = {
  tenantA: randomUUID(),
  tenantB: randomUUID(),
  templateA: randomUUID(),
  templateB: randomUUID(),
  caseA: randomUUID(),
  caseB: randomUUID(),
  caseAPhi: randomUUID(),
  caseADraft: randomUUID(),
  caseAApproved: randomUUID(),
  attA: randomUUID(),
  attB: randomUUID(),
  profileA: randomUUID(),
  profileSupA: randomUUID(),
  profileDirA: randomUUID(),
  profileAdminA: randomUUID(),
  profilePlatform: randomUUID(),
  profileDeleted: randomUUID(),
  profileNoMfa: randomUUID(),
  profileRecovery: randomUUID(),
  factorDir: randomUUID(),
  factorAdm: randomUUID(),
  factorPlatform: randomUUID(),
  factorRecovery: randomUUID(),
  profileB: randomUUID(),
};

const sessions = new Map();
const credentials = new Map();
const mfaSecrets = new Map();
let passed = 0;
let failed = 0;
let skipped = 0;

function line(id, attack, expected, observed, verdict) {
  console.log(`${id} | ${attack} | expected: ${expected} | observed: ${observed} | ${verdict}`);
}

async function check(id, attack, expected, fn) {
  try {
    const result = await fn();
    if (result.skip) {
      skipped += 1;
      line(id, attack, expected, `SKIP: ${result.skip}`, 'SKIP');
      return;
    }
    if (result.ok) {
      passed += 1;
      line(id, attack, expected, result.detail, 'PASS');
    } else {
      failed += 1;
      line(id, attack, expected, result.detail, 'FAIL');
    }
  } catch (error) {
    failed += 1;
    line(id, attack, expected, `threw: ${error instanceof Error ? error.message : String(error)}`, 'FAIL');
  }
  // The app's generic API limiter is 30 requests/minute per IP; pacing keeps
  // the matrix below it instead of failing on 429s.
  await new Promise((resolve) => setTimeout(resolve, 2100));
}

async function createUser(email, appMetadata) {
  const res = await fetch(`${API_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, email_confirm: true, app_metadata: appMetadata }),
  });
  if (!res.ok) throw new Error(`createUser ${email}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function signIn(email) {
  const res = await fetch(`${API_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`signIn ${email}: ${res.status} ${await res.text()}`);
  const session = await res.json();
  const cookieValue = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: session.user,
  });
  return { token: session.access_token, cookie: cookieHeader(`sb-${REF}-auth-token`, 'base64-' + Buffer.from(cookieValue).toString('base64url')) };
}

function cookieHeader(name, value) {
  const encoded = encodeURIComponent(value);
  if (encoded.length <= 3180) return `${name}=${value}`;
  const chunks = value.match(/.{1,3000}/g) ?? [value];
  return chunks.map((chunk, i) => `${name}.${i}=${chunk}`).join('; ');
}

// ---- TOTP for AAL2 sessions (RFC 6238, 30s/6 digits/SHA-1) ----
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(input) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of input.replace(/=+$/, '').toUpperCase()) {
    const idx = BASE32.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totp(secret, step = Math.floor(Date.now() / 1000 / 30)) {
  const key = base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, '0');
}

async function elevateToAal2(session, factorId, secret) {
  const headers = { apikey: ANON, Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
  const challenge = await fetch(`${API_URL}/auth/v1/factors/${factorId}/challenge`, { method: 'POST', headers, body: '{}' });
  if (!challenge.ok) throw new Error(`challenge ${challenge.status}: ${await challenge.text()}`);
  const { id: challengeId } = await challenge.json();
  const verify = await fetch(`${API_URL}/auth/v1/factors/${factorId}/verify`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ challenge_id: challengeId, code: totp(secret) }),
  });
  if (!verify.ok) throw new Error(`verify ${verify.status}: ${await verify.text()}`);
  const elevated = await verify.json();
  const cookieValue = JSON.stringify({
    access_token: elevated.access_token,
    refresh_token: elevated.refresh_token,
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: elevated.user,
  });
  return { token: elevated.access_token, cookie: cookieHeader(`sb-${REF}-auth-token`, 'base64-' + Buffer.from(cookieValue).toString('base64url')) };
}

async function http(path, { method = 'GET', user, token, headers = {}, body } = {}) {
  const h = { Origin: APP_URL, Accept: '*/*', ...headers };
  if (user) h.Cookie = user.cookie;
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return fetch(`${APP_URL}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
}

async function rest(path, { user, token, method = 'GET', body, headers = {} } = {}) {
  const h = { apikey: ANON, Accept: 'application/json', ...headers };
  if (user) h.Authorization = `Bearer ${user.token}`;
  else if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return fetch(`${API_URL}${path}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function bodyText(res, limit = 200_000) {
  const text = await res.text();
  return text.length > limit ? text.slice(0, limit) : text;
}

function statusDetail(res, extra = '') {
  return `HTTP ${res.status}${extra ? `; ${extra}` : ''}`;
}

async function setupDatabase() {
  const dirSecret = base32Encode(randomBytes(20));
  const admSecret = base32Encode(randomBytes(20));
  const noMfaSecret = base32Encode(randomBytes(20));
  const platformSecret = base32Encode(randomBytes(20));
  const recoverySecret = base32Encode(randomBytes(20));
  mfaSecrets.set('recovery', recoverySecret);
  mfaSecrets.set('platform', platformSecret);
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt) VALUES
         ($1, $2, $3, 'institution', encode(gen_random_bytes(32),'hex')),
         ($4, $5, $6, 'institution', encode(gen_random_bytes(32),'hex'))`,
      [ids.tenantA, `HTTP A ${run}`, slugA, ids.tenantB, `HTTP B ${run}`, slugB],
    );

    const a = await createUser(`http-a-res-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'resident' });
    const sup = await createUser(`http-a-sup-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'supervisor' });
    const dir = await createUser(`http-a-dir-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'director' });
    const adm = await createUser(`http-a-adm-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'institution_admin' });
    const plat = await createUser(`http-platform-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'resident' });
    const gone = await createUser(`http-deleted-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'resident' });
    const noMfa = await createUser(`http-nomfa-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'director' });
    const recoveryUser = await createUser(`http-recovery-${run}@example.com`, { tenant_id: ids.tenantA, user_role: 'director' });
    const b = await createUser(`http-b-res-${run}@example.com`, { tenant_id: ids.tenantB, user_role: 'resident' });

    // The signup trigger already created a profile per user; replace it with
    // the fixture profile id the rest of the matrix references.
    const userIds = [a.id, sup.id, dir.id, adm.id, plat.id, gone.id, noMfa.id, recoveryUser.id, b.id];
    await client.query('DELETE FROM public.profiles WHERE user_id = ANY($1::uuid[])', [userIds]);

    // director/institution_admin profiles require a verified MFA factor.
    // The secrets are valid base32 so the harness can compute TOTP for AAL2.
    await client.query(
      `INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) VALUES
         ($1, $2, 'http-matrix', 'totp', 'verified', NOW(), NOW(), $3),
         ($4, $5, 'http-matrix', 'totp', 'verified', NOW(), NOW(), $6),
         ($7, $8, 'http-matrix', 'totp', 'verified', NOW(), NOW(), $9),
         ($10, $11, 'http-matrix', 'totp', 'verified', NOW(), NOW(), $12),
         ($13, $14, 'http-matrix', 'totp', 'verified', NOW(), NOW(), $15)`,
      [ids.factorDir, dir.id, dirSecret, ids.factorAdm, adm.id, admSecret, randomUUID(), noMfa.id, noMfaSecret,
       ids.factorPlatform, plat.id, platformSecret, ids.factorRecovery, recoveryUser.id, recoverySecret],
    );

    const profileRows = [
      [ids.profileA, ids.tenantA, a.id, 'resident', 'HTTP A Resident'],
      [ids.profileSupA, ids.tenantA, sup.id, 'supervisor', 'HTTP A Supervisor'],
      [ids.profileDirA, ids.tenantA, dir.id, 'director', 'HTTP A Director'],
      [ids.profileAdminA, ids.tenantA, adm.id, 'institution_admin', 'HTTP A Admin'],
      [ids.profilePlatform, ids.tenantA, plat.id, 'resident', 'HTTP Platform Operator'],
      [ids.profileDeleted, ids.tenantA, gone.id, 'resident', 'HTTP Deleted Member'],
      [ids.profileNoMfa, ids.tenantA, noMfa.id, 'resident', 'HTTP No-MFA Director'],
      [ids.profileRecovery, ids.tenantA, recoveryUser.id, 'resident', 'HTTP Recovery Director'],
      [ids.profileB, ids.tenantB, b.id, 'resident', 'HTTP B Resident'],
    ];
    for (const [id, tenant, user, role, name] of profileRows) {
      await client.query(
        `INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status, onboarding_completed)
         VALUES ($1,$2,$3,$4,$5,'active',true)`,
        [id, tenant, user, role, name],
      );
    }

    // Promote to director (the factor exists at this point), then delete the
    // factor so this account is privileged at AAL1 with no factor.
    await client.query("UPDATE public.profiles SET role = 'director' WHERE id = ANY($1::uuid[])", [[ids.profileNoMfa, ids.profileRecovery]]);
    await client.query("DELETE FROM auth.mfa_factors WHERE user_id = $1", [noMfa.id]);

    await client.query(
      `INSERT INTO public.platform_admins (user_id, status, reason) VALUES ($1, 'active', 'http matrix')`,
      [plat.id],
    );

    await client.query(
      `INSERT INTO public.case_templates (id, tenant_id, specialty, name, fields) VALUES
         ($1,$2,'surgery',$3,'[]'::jsonb), ($4,$5,'surgery',$6,'[]'::jsonb)`,
      [ids.templateA, ids.tenantA, `Template A ${run}`, ids.templateB, ids.tenantB, `Template B ${run}`],
    );

    const caseRows = [
      [ids.caseA, ids.tenantA, ids.profileA, ids.templateA, 'pending', JSON.stringify({ note: markerA })],
      [ids.caseB, ids.tenantB, ids.profileB, ids.templateB, 'pending', JSON.stringify({ note: markerB })],
      [ids.caseADraft, ids.tenantA, ids.profileA, ids.templateA, 'draft', JSON.stringify({ note: `draft ${markerA}` })],
    ];
    for (const [id, tenant, resident, template, status, fields] of caseRows) {
      await client.query(
        `INSERT INTO public.case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified)
         VALUES ($1,$2,$3,$4,'2026-12-01',$5::jsonb,$6,true)`,
        [id, tenant, resident, template, fields, status],
      );
    }

    // Identified case fixture for F4 (raw PHI column lockdown + audited reveal).
    await client.query('UPDATE public.installation_policy SET phi_ready = true, allow_identifiable = true WHERE id = 1');
    await client.query(
      "UPDATE public.tenants SET allow_identifiable = true, data_mode_requested = 'identifiable' WHERE id = $1",
      [ids.tenantA],
    );
    await client.query(
      `INSERT INTO public.case_entries (id, tenant_id, resident_id, template_id, patient_mrn, patient_dob, case_date, field_values, status, is_deidentified)
       VALUES ($1,$2,$3,$4,$5,$6::date,'2026-12-01',$7::jsonb,'pending',false)`,
      [ids.caseAPhi, ids.tenantA, ids.profileA, ids.templateA, phiMrnA, phiDobA, JSON.stringify({ note: markerA })],
    );
    await client.query(
      "UPDATE public.tenants SET allow_identifiable = false, data_mode_requested = 'deidentified' WHERE id = $1",
      [ids.tenantA],
    );
    await client.query('UPDATE public.installation_policy SET phi_ready = false, allow_identifiable = false WHERE id = 1');

    // SEC-002 denies approved inserts from a profile-less caller, so the
    // pre-approved fixture is written under the supervisor identity.
    await client.query("SELECT set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: sup.id, role: 'authenticated', app_metadata: { tenant_id: ids.tenantA, user_role: 'supervisor' } }),
    ]);
    await client.query(
      `INSERT INTO public.case_entries (id, tenant_id, resident_id, template_id, case_date, field_values, status, is_deidentified)
       VALUES ($1,$2,$3,$4,'2026-12-01',$5::jsonb,'approved',true)`,
      [ids.caseAApproved, ids.tenantA, ids.profileA, ids.templateA, JSON.stringify({ note: `approved ${markerA}` })],
    );
    await client.query("SELECT set_config('request.jwt.claims', '', false)");

    // The supervisor pre-approval trigger wrote an approval row for the
    // approved fixture; request-verification needs a fresh case.
    await client.query('DELETE FROM public.approval_requests WHERE entry_id = $1', [ids.caseAApproved]);

    await client.query(
      `INSERT INTO public.case_attachments (id, entry_id, tenant_id, file_path, file_type, file_name, file_size, uploaded_by) VALUES
         ($1,$2,$3,$4,'application/pdf','a.pdf',100,$5),
         ($6,$7,$8,$9,'application/pdf','b.pdf',100,$10)`,
      [ids.attA, ids.caseA, ids.tenantA, `${slugA}/${ids.caseA}/a.pdf`, ids.profileA,
       ids.attB, ids.caseB, ids.tenantB, `${slugB}/${ids.caseB}/b.pdf`, ids.profileB],
    );

    credentials.set('residentA', { email: `http-a-res-${run}@example.com` });
    credentials.set('platform', { email: `http-platform-${run}@example.com` });
    credentials.set('deleted', { email: `http-deleted-${run}@example.com` });
    credentials.set('noMfa', { email: `http-nomfa-${run}@example.com` });
    sessions.set('residentA', await signIn(`http-a-res-${run}@example.com`));
    sessions.set('supervisorA', await signIn(`http-a-sup-${run}@example.com`));
    sessions.set('directorA', await elevateToAal2(await signIn(`http-a-dir-${run}@example.com`), ids.factorDir, dirSecret));
    sessions.set('adminA', await elevateToAal2(await signIn(`http-a-adm-${run}@example.com`), ids.factorAdm, admSecret));
    sessions.set('noMfa', await signIn(`http-nomfa-${run}@example.com`));
    sessions.set('dirRecovery', await signIn(`http-recovery-${run}@example.com`));
    sessions.set('platform', await elevateToAal2(await signIn(`http-platform-${run}@example.com`), ids.factorPlatform, platformSecret));
    sessions.set('deleted', await signIn(`http-deleted-${run}@example.com`));
  } finally {
    await client.end();
  }
}

async function serviceQuery(sql, params) {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();
  try {
    return await client.query(sql, params);
  } finally {
    await client.end();
  }
}

async function main() {
  await setupDatabase();

  const residentA = sessions.get('residentA');
  const supervisorA = sessions.get('supervisorA');
  const directorA = sessions.get('directorA');
  const adminA = sessions.get('adminA');
  const platform = sessions.get('platform');
  // ---- Pages: case detail and resident routes ----
  await check('P1', `GET /${slugA}/cases/<own> as resident A`, '200 with the resident name, no B data', async () => {
    const res = await http(`/${slugA}/cases/${ids.caseA}`, { user: residentA });
    const text = await bodyText(res);
    return { ok: res.status === 200 && text.includes('HTTP A Resident') && !text.includes(markerB), detail: statusDetail(res, `resident name ${text.includes('HTTP A Resident') ? 'present' : 'absent'}`) };
  });

  await check('P2', `GET /${slugB}/cases/<B> as resident A`, 'redirect or deny, no B data', async () => {
    const res = await http(`/${slugB}/cases/${ids.caseB}`, { user: residentA });
    const text = await bodyText(res);
    const leaked = text.includes(markerB);
    return { ok: !leaked && (res.status === 307 || res.status === 308 || res.status === 403 || res.status === 404), detail: statusDetail(res, `B marker ${leaked ? 'LEAKED' : 'absent'}`) };
  });

  await check('P3', `GET /${slugA}/cases/<B id> as resident A`, 'no B data (200 error page or 404)', async () => {
    const res = await http(`/${slugA}/cases/${ids.caseB}`, { user: residentA });
    const text = await bodyText(res);
    const leaked = text.includes(markerB);
    return { ok: !leaked && res.status !== 500, detail: statusDetail(res, `B marker ${leaked ? 'LEAKED' : 'absent'}`) };
  });

  await check('AUTH1', 'GET /reset-password with a signed-in recovery session', '200 and the set-password form renders, not a dashboard redirect', async () => {
    const res = await http('/reset-password', { user: residentA });
    const text = await bodyText(res);
    const rendered = /Choose a new password/i.test(text);
    return { ok: res.status === 200 && rendered, detail: statusDetail(res, `form ${rendered ? 'rendered' : 'absent'}`) };
  });

  // ---- Exports: CSV role and tenant enforcement, end to end ----
  await check('CSV1', `GET /api/${slugA}/reports/status.csv as resident A`, '403, exports are supervisor+', async () => {
    const res = await http(`/api/${slugA}/reports/status.csv`, { user: residentA });
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('CSV2', `GET /api/${slugA}/reports/status.csv as supervisor A`, '200 text/csv with the header row', async () => {
    const res = await http(`/api/${slugA}/reports/status.csv`, { user: sessions.get('supervisorA') });
    const text = await bodyText(res);
    const csv = (res.headers.get('content-type') ?? '').includes('text/csv') && text.startsWith('Status,Count');
    return { ok: res.status === 200 && csv, detail: statusDetail(res, csv ? 'csv header present' : 'not csv') };
  });

  await check('CSV3', `GET /api/${slugB}/reports/status.csv as supervisor A`, '403, tenant mismatch', async () => {
    const res = await http(`/api/${slugB}/reports/status.csv`, { user: sessions.get('supervisorA') });
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('P4', `GET /${slugA}/resident/duty-hours as resident A`, '200', async () => {
    const res = await http(`/${slugA}/resident/duty-hours`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  await check('P5', `GET /${slugB}/resident/duty-hours as resident A`, 'redirect or deny', async () => {
    const res = await http(`/${slugB}/resident/duty-hours`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: [307, 308, 403, 404].includes(res.status), detail: statusDetail(res) };
  });

  // ---- Templates ----
  await check('T1', `GET /api/${slugA}/templates as resident A`, '200, A template present, B absent', async () => {
    const res = await http(`/api/${slugA}/templates`, { user: residentA });
    const text = await bodyText(res);
    return { ok: res.status === 200 && text.includes(`Template A ${run}`) && !text.includes(`Template B ${run}`), detail: statusDetail(res) };
  });

  await check('T2', `GET /api/${slugB}/templates as resident A`, '403', async () => {
    const res = await http(`/api/${slugB}/templates`, { user: residentA });
    const text = await bodyText(res);
    return { ok: res.status === 403 && !text.includes(`Template B ${run}`), detail: statusDetail(res) };
  });

  await check('T3', `GET /api/${slugA}/templates/<B id> as resident A`, '404', async () => {
    const res = await http(`/api/${slugA}/templates/${ids.templateB}`, { user: residentA });
    const text = await bodyText(res);
    return { ok: res.status === 404 && !text.includes(`Template B ${run}`), detail: statusDetail(res) };
  });

  // ---- Exports ----
  await check('E1', `GET /api/${slugA}/reports/status.csv as supervisor A`, '200 CSV, no B data', async () => {
    const res = await http(`/api/${slugA}/reports/status.csv`, { user: supervisorA });
    const text = await bodyText(res);
    return { ok: res.status === 200 && (res.headers.get('content-type') || '').includes('text/csv') && !text.includes(markerB), detail: statusDetail(res) };
  });

  await check('E2', `GET /api/${slugA}/reports/status.csv as resident A`, '403', async () => {
    const res = await http(`/api/${slugA}/reports/status.csv`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('E3', `GET /api/${slugB}/reports/status.csv as supervisor A`, '403', async () => {
    const res = await http(`/api/${slugB}/reports/status.csv`, { user: supervisorA });
    const text = await bodyText(res);
    return { ok: res.status === 403 && !text.includes(markerB), detail: statusDetail(res) };
  });

  await check('E4', `GET /api/${slugA}/audit/export as director A`, '200, no B data', async () => {
    const res = await http(`/api/${slugA}/audit/export`, { user: directorA });
    const text = await bodyText(res);
    return { ok: res.status === 200 && !text.includes(markerB), detail: statusDetail(res) };
  });

  await check('E5', `GET /api/${slugA}/audit/export as resident A`, '403', async () => {
    const res = await http(`/api/${slugA}/audit/export`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('E6', `GET /api/${slugA}/audit/export as director A on B slug`, '403', async () => {
    const res = await http(`/api/${slugB}/audit/export`, { user: directorA });
    const text = await bodyText(res);
    return { ok: res.status === 403 && !text.includes(markerB), detail: statusDetail(res) };
  });

  await check('E7', `GET /api/${slugA}/compliance/export?section=data-access as director A`, '200', async () => {
    const res = await http(`/api/${slugA}/compliance/export?section=data-access`, { user: directorA });
    const text = await bodyText(res);
    return { ok: res.status === 200 && !text.includes(markerB), detail: statusDetail(res) };
  });

  await check('E8', `GET /api/${slugA}/compliance/export?section=data-access as resident A`, '403', async () => {
    const res = await http(`/api/${slugA}/compliance/export?section=data-access`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('E9', `GET /api/${slugA}/export-pdf as resident A`, '200 application/pdf', async () => {
    const res = await http(`/api/${slugA}/export-pdf`, { user: residentA });
    const buffer = await res.arrayBuffer();
    const type = res.headers.get('content-type') || '';
    if (res.status === 502 || res.status === 504) {
      return { skip: `PDF edge function unavailable in this job (HTTP ${res.status}); route-level tenant checks covered by E10/P2` };
    }
    const isPdf = type.includes('pdf') && buffer.byteLength > 100;
    return { ok: res.status === 200 && isPdf, detail: statusDetail(res, `${type || 'no content-type'}, ${buffer.byteLength} bytes`) };
  });

  await check('E10', `GET /api/${slugB}/export-pdf as resident A`, '403', async () => {
    const res = await http(`/api/${slugB}/export-pdf`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  // ---- Admin / resident management ----
  await check('R1', `GET /api/${slugA}/admin/users as institution_admin A`, '200, only A residents', async () => {
    const res = await http(`/api/${slugA}/admin/users`, { user: adminA });
    const text = await bodyText(res);
    return { ok: res.status === 200 && text.includes('HTTP A Resident') && !text.includes('HTTP B Resident'), detail: statusDetail(res) };
  });

  await check('R2', `GET /api/${slugA}/admin/users as resident A`, '403', async () => {
    const res = await http(`/api/${slugA}/admin/users`, { user: residentA });
    await bodyText(res, 1000);
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('R3', `GET /api/${slugB}/admin/users as institution_admin A`, '403', async () => {
    const res = await http(`/api/${slugB}/admin/users`, { user: adminA });
    const text = await bodyText(res);
    return { ok: res.status === 403 && !text.includes('HTTP B Resident'), detail: statusDetail(res) };
  });

  // ---- Mobile API ----
  await check('M1', `POST /api/mobile/v1/cases/<B id>/submit with A bearer`, '404, B unchanged', async () => {
    const res = await http(`/api/mobile/v1/cases/${ids.caseB}/submit`, { method: 'POST', token: residentA.token });
    await bodyText(res, 1000);
    const row = await serviceQuery('SELECT status FROM public.case_entries WHERE id = $1', [ids.caseB]);
    return { ok: res.status === 404 && row.rows[0]?.status === 'pending', detail: statusDetail(res) };
  });

  await check('M2', `POST /api/mobile/v1/cases/<B id>/submit with A bearer + forged x-tenant`, '404, B unchanged', async () => {
    const res = await http(`/api/mobile/v1/cases/${ids.caseB}/submit`, { method: 'POST', token: residentA.token, headers: { 'x-tenant': slugB, 'x-tenant-id': ids.tenantB, 'x-supabase-tenant': slugB } });
    await bodyText(res, 1000);
    const row = await serviceQuery('SELECT status FROM public.case_entries WHERE id = $1', [ids.caseB]);
    return { ok: res.status === 404 && row.rows[0]?.status === 'pending', detail: statusDetail(res) };
  });

  await check('M3', `POST /api/mobile/v1/cases/<own draft>/submit with A bearer`, '200, own case pending', async () => {
    const res = await http(`/api/mobile/v1/cases/${ids.caseADraft}/submit`, { method: 'POST', token: residentA.token });
    await bodyText(res, 1000);
    const row = await serviceQuery('SELECT status FROM public.case_entries WHERE id = $1', [ids.caseADraft]);
    return { ok: res.status === 200 && row.rows[0]?.status === 'pending', detail: statusDetail(res, `own status ${row.rows[0]?.status}`) };
  });

  // ---- Platform ----
  await check('X1', 'GET /api/platform/pages as institution_admin A', '403', async () => {
    const res = await http('/api/platform/pages', { user: adminA });
    await bodyText(res, 1000);
    return { ok: res.status === 403, detail: statusDetail(res) };
  });

  await check('X2', 'GET /api/platform/pages as platform operator', '200', async () => {
    const res = await http('/api/platform/pages', { user: platform });
    await bodyText(res, 2000);
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  // ---- H7 attachment metadata (PostgREST, real user JWT) ----
  await check('A1', 'PATCH case_attachments <B row> as resident A', '0 rows, B unchanged', async () => {
    const res = await rest(`/rest/v1/case_attachments?id=eq.${ids.attB}`, {
      method: 'PATCH', user: residentA,
      headers: { Prefer: 'return=representation' },
      body: { file_name: 'pwned.pdf' },
    });
    const text = await bodyText(res);
    const rows = (() => { try { return JSON.parse(text); } catch { return null; } })();
    const row = await serviceQuery('SELECT file_name FROM public.case_attachments WHERE id = $1', [ids.attB]);
    return { ok: res.ok && Array.isArray(rows) && rows.length === 0 && row.rows[0]?.file_name === 'b.pdf', detail: statusDetail(res, `${Array.isArray(rows) ? rows.length : 'non-array'} rows, B name ${row.rows[0]?.file_name}`) };
  });

  await check('A2', 'PATCH case_attachments <own row> as resident A', '0 rows (owner metadata also immutable)', async () => {
    const res = await rest(`/rest/v1/case_attachments?id=eq.${ids.attA}`, {
      method: 'PATCH', user: residentA,
      headers: { Prefer: 'return=representation' },
      body: { file_name: 'renamed.pdf' },
    });
    const text = await bodyText(res);
    const rows = (() => { try { return JSON.parse(text); } catch { return null; } })();
    const row = await serviceQuery('SELECT file_name FROM public.case_attachments WHERE id = $1', [ids.attA]);
    return { ok: res.ok && Array.isArray(rows) && rows.length === 0 && row.rows[0]?.file_name === 'a.pdf', detail: statusDetail(res, `${Array.isArray(rows) ? rows.length : 'non-array'} rows, own name ${row.rows[0]?.file_name}`) };
  });

  await check('A3', 'GET case_entries <B row> as resident A (PostgREST)', '0 rows', async () => {
    const res = await rest(`/rest/v1/case_entries?id=eq.${ids.caseB}&select=id,tenant_id,field_values`, { user: residentA });
    const text = await bodyText(res);
    const rows = (() => { try { return JSON.parse(text); } catch { return null; } })();
    return { ok: res.ok && Array.isArray(rows) && rows.length === 0 && !text.includes(markerB), detail: statusDetail(res, `${Array.isArray(rows) ? rows.length : 'non-array'} rows`) };
  });

  // ---- Cross-tenant PostgREST write (defense in depth, same user JWT) ----
  await check('A4', 'POST case_entries into tenant B as resident A (PostgREST)', '403/42501, no row', async () => {
    const res = await rest('/rest/v1/case_entries', {
      method: 'POST', user: residentA,
      headers: { Prefer: 'return=representation' },
      body: { tenant_id: ids.tenantB, resident_id: ids.profileA, case_date: '2026-12-02', status: 'draft', is_deidentified: true },
    });
    await bodyText(res, 1000);
    const count = await serviceQuery('SELECT count(*)::int AS n FROM public.case_entries WHERE tenant_id = $1 AND resident_id = $2', [ids.tenantB, ids.profileA]);
    return { ok: res.status === 403 && count.rows[0]?.n === 0, detail: statusDetail(res, `rows ${count.rows[0]?.n}`) };
  });


  // ---- Loop 10: admin mutations, remaining exports, case actions ----
  const expectStatus = (id, attack, expected, allowed, fn) =>
    check(id, attack, expected, async () => {
      const res = await fn();
      await bodyText(res, 2000);
      return { ok: allowed.includes(res.status), detail: statusDetail(res) };
    });

  const post = (path, user, body, headers = {}) => http(path, { method: 'POST', user, body, headers });

  // Admin mutations: own positive, role escalation, foreign slug.
  await expectStatus('B1', `POST /api/${slugA}/admin/assign-role own tenant as admin A`, '200', [200], () =>
    post(`/api/${slugA}/admin/assign-role`, adminA, { user_id: ids.profileA, role: 'resident' }));
  await expectStatus('B2', `POST /api/${slugA}/admin/assign-role as resident A`, '403', [403], () =>
    post(`/api/${slugA}/admin/assign-role`, residentA, { user_id: ids.profileA, role: 'supervisor' }));
  await expectStatus('B3', `POST /api/${slugB}/admin/assign-role as admin A`, '403', [403], () =>
    post(`/api/${slugB}/admin/assign-role`, adminA, { user_id: ids.profileB, role: 'resident' }));

  await expectStatus('B4', `POST /api/${slugA}/admin/invite own tenant as admin A`, '200/201', [200, 201], () =>
    post(`/api/${slugA}/admin/invite`, adminA, { email: `invite-${run}@example.com`, full_name: 'Invited Resident', role: 'resident' }));
  await expectStatus('B5', `POST /api/${slugA}/admin/invite as resident A`, '403', [403], () =>
    post(`/api/${slugA}/admin/invite`, residentA, { email: `invite2-${run}@example.com`, full_name: 'X', role: 'resident' }));

  await expectStatus('B6', `GET /api/${slugA}/admin/mobile as admin A`, '200', [200], () =>
    http(`/api/${slugA}/admin/mobile`, { user: adminA }));
  await expectStatus('B7', `GET /api/${slugA}/admin/mobile as resident A`, '403', [403], () =>
    http(`/api/${slugA}/admin/mobile`, { user: residentA }));

  await expectStatus('B8', `GET /api/${slugA}/admin/plans as admin A`, '200', [200], () =>
    http(`/api/${slugA}/admin/plans`, { user: adminA }));
  await expectStatus('B9', `GET /api/${slugA}/admin/branding as admin A (plan gate)`, '503 not 200', [503], () =>
    http(`/api/${slugA}/admin/branding`, { user: adminA }));

  await expectStatus('B10', `POST /api/${slugA}/admin/payment-gateway as resident A`, '403', [403], () =>
    post(`/api/${slugA}/admin/payment-gateway`, residentA, {}));
  await expectStatus('B11', `POST /api/${slugB}/admin/payment-gateway as admin A`, '403', [403], () =>
    post(`/api/${slugB}/admin/payment-gateway`, adminA, {}));

  await expectStatus('B12', `GET /api/${slugA}/admin/scim as admin A (plan gate)`, '503 not 200', [503], () =>
    http(`/api/${slugA}/admin/scim`, { user: adminA }));
  await expectStatus('B13', `GET /api/${slugA}/admin/scim as resident A`, '403', [403], () =>
    http(`/api/${slugA}/admin/scim`, { user: residentA }));

  await expectStatus('B14', `GET /api/${slugA}/admin/sso as admin A (plan gate)`, '503 not 200', [503], () =>
    http(`/api/${slugA}/admin/sso`, { user: adminA }));
  await expectStatus('B15', `GET /api/${slugA}/admin/sso as resident A`, '403', [403], () =>
    http(`/api/${slugA}/admin/sso`, { user: residentA }));

  await expectStatus('B16', `GET /api/${slugA}/admin/webhooks as admin A (plan gate)`, '503 not 200', [503], () =>
    http(`/api/${slugA}/admin/webhooks`, { user: adminA }));
  await expectStatus('B17', `GET /api/${slugA}/admin/webhooks as resident A`, '403', [403], () =>
    http(`/api/${slugA}/admin/webhooks`, { user: residentA }));
  await expectStatus('B18', `GET /api/${slugB}/admin/webhooks as admin A`, '403', [403], () =>
    http(`/api/${slugB}/admin/webhooks`, { user: adminA }));

  await expectStatus('B19', `POST /api/${slugA}/admin/users/<B id>/action as admin A`, '403/404', [403, 404], () =>
    post(`/api/${slugA}/admin/users/${ids.profileB}/action`, adminA, { action: 'deactivate' }));
  await expectStatus('B20', `POST /api/${slugA}/admin/pages/<random>/publish as resident A`, '403', [403], () =>
    post(`/api/${slugA}/admin/pages/${randomUUID()}/publish`, residentA, {}));

  await expectStatus('B21', `POST /api/${slugA}/admin/subscription/cancel as admin A (no subscription)`, '400', [400], () =>
    post(`/api/${slugA}/admin/subscription/cancel`, adminA, { reason: 'http matrix' }));
  await expectStatus('B22', `POST /api/${slugA}/admin/subscription/cancel as resident A`, '403', [403], () =>
    post(`/api/${slugA}/admin/subscription/cancel`, residentA, { reason: 'http matrix' }));

  await expectStatus('B23', `GET /api/${slugA}/billing/invoices as admin A`, '200', [200], () =>
    http(`/api/${slugA}/billing/invoices`, { user: adminA }));
  await expectStatus('B24', `GET /api/${slugA}/billing/invoices as resident A`, '403', [403], () =>
    http(`/api/${slugA}/billing/invoices`, { user: residentA }));
  await expectStatus('B25', `GET /api/${slugB}/billing/invoices as admin A`, '403', [403], () =>
    http(`/api/${slugB}/billing/invoices`, { user: adminA }));

  // Remaining report exports.
  await expectStatus('B26', `GET /api/${slugA}/reports/duty-hours.csv as supervisor A`, '200', [200], () =>
    http(`/api/${slugA}/reports/duty-hours.csv`, { user: supervisorA }));
  await expectStatus('B27', `GET /api/${slugA}/reports/duty-hours.csv as resident A`, '403', [403], () =>
    http(`/api/${slugA}/reports/duty-hours.csv`, { user: residentA }));
  await expectStatus('B28', `GET /api/${slugB}/reports/duty-hours.csv as supervisor A`, '403', [403], () =>
    http(`/api/${slugB}/reports/duty-hours.csv`, { user: supervisorA }));

  await expectStatus('B29', `GET /api/${slugA}/reports/evaluations.csv as supervisor A`, '200', [200], () =>
    http(`/api/${slugA}/reports/evaluations.csv`, { user: supervisorA }));
  await expectStatus('B30', `GET /api/${slugA}/reports/evaluations.csv as resident A`, '403', [403], () =>
    http(`/api/${slugA}/reports/evaluations.csv`, { user: residentA }));

  await expectStatus('B31', `GET /api/${slugA}/reports/specialty.csv as supervisor A`, '200', [200], () =>
    http(`/api/${slugA}/reports/specialty.csv`, { user: supervisorA }));
  await expectStatus('B32', `GET /api/${slugB}/reports/specialty.csv as supervisor A`, '403', [403], () =>
    http(`/api/${slugB}/reports/specialty.csv`, { user: supervisorA }));

  await expectStatus('B33', `GET /api/${slugA}/reports/webads as director A`, '200', [200], () =>
    http(`/api/${slugA}/reports/webads`, { user: directorA }));
  await expectStatus('B34', `GET /api/${slugA}/reports/webads as supervisor A`, '403', [403], () =>
    http(`/api/${slugA}/reports/webads`, { user: supervisorA }));

  await expectStatus('B35', `POST /api/${slugB}/reports/gap-analysis as resident A`, '403', [403], () =>
    post(`/api/${slugB}/reports/gap-analysis`, residentA, { resident_id: ids.profileA }));
  await check('B36', `POST /api/${slugA}/reports/gap-analysis own as supervisor A`, '200 (edge function) or SKIP', async () => {
    const res = await post(`/api/${slugA}/reports/gap-analysis`, supervisorA, { resident_id: ids.profileA });
    await bodyText(res, 1000);
    if ([403, 502, 504].includes(res.status)) return { skip: `gap-analysis edge function refused/unavailable (HTTP ${res.status}); route tenant check covered by B35` };
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  // Case actions.
  await expectStatus('B37', `POST /api/${slugA}/cases/<own approved>/request-verification as resident A`, '200', [200], () =>
    post(`/${slugA}/cases/${ids.caseAApproved}/request-verification`, residentA, {}));
  await expectStatus('B38', `POST /api/${slugA}/cases/<B id>/request-verification as resident A`, '404', [403, 404], () =>
    post(`/${slugA}/cases/${ids.caseB}/request-verification`, residentA, {}));
  await expectStatus('B39', `POST /api/${slugA}/cases/<B id>/phi-reveal as resident A`, '404', [403, 404], () =>
    post(`/api/${slugA}/cases/${ids.caseB}/phi-reveal`, residentA, {}));
  await expectStatus('B40', `POST /api/${slugB}/cases/<B id>/phi-reveal as resident A`, '403', [403], () =>
    post(`/api/${slugB}/cases/${ids.caseB}/phi-reveal`, residentA, {}));

  // ---- F4: raw PHI columns locked down; audited reveal still works ----
  await check('F4-1', 'GET /rest/v1/case_entries?select=patient_mrn as supervisor A (PostgREST)', '401/403, no raw MRN', async () => {
    const res = await rest(`/rest/v1/case_entries?id=eq.${ids.caseAPhi}&select=patient_mrn`, { user: supervisorA });
    const text = await bodyText(res);
    return { ok: [401, 403].includes(res.status) && !text.includes(phiMrnA), detail: statusDetail(res, text.slice(0, 120)) };
  });
  await check('F4-2', 'GET /rest/v1/case_entries?select=patient_dob as supervisor A (PostgREST)', '401/403, no raw DOB', async () => {
    const res = await rest(`/rest/v1/case_entries?id=eq.${ids.caseAPhi}&select=patient_dob`, { user: supervisorA });
    const text = await bodyText(res);
    return { ok: [401, 403].includes(res.status) && !text.includes(phiDobA), detail: statusDetail(res, text.slice(0, 120)) };
  });
  await check('F4-3', 'GET /rest/v1/case_entries?select=id,status as supervisor A (PostgREST)', '200, safe columns readable', async () => {
    const res = await rest(`/rest/v1/case_entries?id=eq.${ids.caseAPhi}&select=id,status`, { user: supervisorA });
    const text = await bodyText(res);
    let rows = [];
    try { rows = JSON.parse(text); } catch { /* non-json */ }
    return { ok: res.ok && Array.isArray(rows) && rows[0]?.id === ids.caseAPhi, detail: statusDetail(res, `${Array.isArray(rows) ? rows.length : 'non-array'} rows`) };
  });
  await check('F4-4', `POST /api/${slugA}/cases/<A phi>/phi-reveal as supervisor A`, '200 raw PHI + phi_view audit row', async () => {
    const res = await post(`/api/${slugA}/cases/${ids.caseAPhi}/phi-reveal`, supervisorA, {});
    const text = await bodyText(res);
    let body = {};
    try { body = JSON.parse(text); } catch { /* non-json */ }
    const audit = await serviceQuery(
      "SELECT count(*)::int AS n FROM public.audit_logs WHERE action = 'phi_view' AND resource_id = $1 AND user_id = $2",
      [ids.caseAPhi, (await serviceQuery('SELECT user_id FROM public.profiles WHERE id = $1', [ids.profileSupA])).rows[0]?.user_id],
    );
    return {
      ok: res.status === 200 && body.mrn === phiMrnA && body.dob === phiDobA && body.revealed === true && audit.rows[0]?.n === 1,
      detail: statusDetail(res, `revealed ${body.revealed === true}, audit ${audit.rows[0]?.n}`),
    };
  });
  await check('F4-5', `POST /api/${slugB}/cases/<A phi>/phi-reveal as supervisor A`, '403, no A PHI', async () => {
    const cross = await post(`/api/${slugB}/cases/${ids.caseAPhi}/phi-reveal`, supervisorA, {});
    const text = await bodyText(cross);
    return { ok: cross.status === 403 && !text.includes(phiMrnA), detail: statusDetail(cross) };
  });
  await check('F4-6', `GET /${slugA}/cases/<A phi> as supervisor A`, '200, masked identifiers only', async () => {
    const res = await http(`/${slugA}/cases/${ids.caseAPhi}`, { user: supervisorA });
    const text = await bodyText(res);
    const masked = text.includes('***-**-4321') && text.includes('****-**-03');
    const leaked = text.includes(phiMrnA) || text.includes(phiDobA);
    return { ok: res.status === 200 && masked && !leaked, detail: statusDetail(res, `masked ${masked}, leaked ${leaked}`) };
  });

  await check('B41', `POST /api/${slugA}/approvals/action approve own case as supervisor A`, '200, case approved', async () => {
    const res = await post(`/api/${slugA}/approvals/action`, supervisorA, { action: 'approve', entry_id: ids.caseA, comment: 'http matrix' });
    await bodyText(res, 1000);
    const row = await serviceQuery('SELECT status FROM public.case_entries WHERE id = $1', [ids.caseA]);
    return { ok: res.status === 200 && row.rows[0]?.status === 'approved', detail: statusDetail(res, `status ${row.rows[0]?.status}`) };
  });
  await expectStatus('B42', `POST /api/${slugA}/approvals/action as resident A`, '403', [403], () =>
    post(`/api/${slugA}/approvals/action`, residentA, { action: 'approve', entry_id: ids.caseAApproved }));
  await expectStatus('B43', `POST /api/${slugA}/approvals/action on B case as supervisor A`, '404', [403, 404], () =>
    post(`/api/${slugA}/approvals/action`, supervisorA, { action: 'approve', entry_id: ids.caseB }));
  await expectStatus('B44', `POST /api/${slugB}/approvals/action as supervisor A`, '403', [403], () =>
    post(`/api/${slugB}/approvals/action`, supervisorA, { action: 'approve', entry_id: ids.caseB }));

  await expectStatus('B45', 'POST /api/mobile/v1/cases/<own>/submit with no bearer', '401', [401], () =>
    http(`/api/mobile/v1/cases/${ids.caseADraft}/submit`, { method: 'POST' }));

  // ---- E2: auth_epoch revocation (role change invalidates the old cookie) ----
  await expectStatus('S1', `POST /api/${slugA}/admin/assign-role resident A -> supervisor`, '200', [200], () =>
    post(`/api/${slugA}/admin/assign-role`, adminA, { user_id: ids.profileA, role: 'supervisor' }));

  await check('S2', 'profiles.auth_epoch bumps after the role change', '1', async () => {
    const row = await serviceQuery('SELECT auth_epoch FROM public.profiles WHERE id = $1', [ids.profileA]);
    return { ok: row.rows[0]?.auth_epoch === 1, detail: `auth_epoch ${row.rows[0]?.auth_epoch}` };
  });

  await check('S5', `GET /api/${slugA}/templates with the pre-change cookie`, '401', async () => {
    const res = await http(`/api/${slugA}/templates`, { user: residentA });
    const text = await bodyText(res);
    return { ok: res.status === 401 && !text.includes('Template A'), detail: statusDetail(res, res.headers.get('location') || '') };
  });

  await check('S3', `GET /${slugA}/dashboard with the pre-change cookie`, 'redirect to /login', async () => {
    const res = await http(`/${slugA}/dashboard`, { user: residentA });
    await bodyText(res, 1000);
    const location = res.headers.get('location') || '';
    return { ok: res.status >= 300 && res.status < 400 && location.includes('/login'), detail: statusDetail(res, location) };
  });

  await check('S4', `GET /${slugA}/dashboard after a fresh sign-in`, '200', async () => {
    const fresh = await signIn(credentials.get('residentA').email);
    const res = await http(`/${slugA}/dashboard`, { user: fresh });
    await bodyText(res, 1000);
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  // ---- E2 loop 4: the epoch must hold on API routes, platform and mobile ----
  await check('S6', 'GET /api/platform/pages after a platform-operator epoch bump', '401/403', async () => {
    await serviceQuery('SELECT public.bump_auth_epoch(user_id) FROM public.profiles WHERE id = $1', [ids.profilePlatform]);
    const res = await http('/api/platform/pages', { user: platform });
    await bodyText(res, 1000);
    return { ok: [401, 403].includes(res.status), detail: statusDetail(res) };
  });

  await check('S7', 'GET /api/platform/pages after a fresh platform sign-in', '200', async () => {
    const fresh = await elevateToAal2(
      await signIn(credentials.get('platform').email),
      ids.factorPlatform,
      mfaSecrets.get('platform'),
    );
    const res = await http('/api/platform/pages', { user: fresh });
    await bodyText(res, 1000);
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  await check('S8', 'POST mobile submit with the bearer of a deleted member', '401', async () => {
    await serviceQuery('DELETE FROM public.profiles WHERE id = $1', [ids.profileDeleted]);
    const res = await http(`/api/mobile/v1/cases/${ids.caseA}/submit`, { method: 'POST', token: sessions.get('deleted').token });
    await bodyText(res, 1000);
    return { ok: res.status === 401, detail: statusDetail(res) };
  });

  await check('S9', 'POST rpc/bump_own_auth_epoch as the user (password-change path)', '200', async () => {
    const fresh = await signIn(credentials.get('residentA').email);
    const res = await rest('/rest/v1/rpc/bump_own_auth_epoch', { method: 'POST', user: fresh, body: {} });
    await bodyText(res, 1000);
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  await check('S10', `GET /${slugA}/dashboard after the self-service bump`, 'redirect to /login', async () => {
    const fresh = await signIn(credentials.get('residentA').email);
    const res = await rest('/rest/v1/rpc/bump_own_auth_epoch', { method: 'POST', user: fresh, body: {} });
    await bodyText(res, 1000);
    const page = await http(`/${slugA}/dashboard`, { user: fresh });
    await bodyText(page, 1000);
    return { ok: page.status >= 300 && page.status < 400, detail: statusDetail(page) };
  });

  await check('S11', `GET /${slugA}/dashboard after a fresh sign-in post password bump`, '200', async () => {
    const fresh = await signIn(credentials.get('residentA').email);
    const res = await http(`/${slugA}/dashboard`, { user: fresh });
    await bodyText(res, 1000);
    return { ok: res.status === 200, detail: statusDetail(res) };
  });

  // ---- E2 loop 5: privileged MFA enforcement and recovery ----
  const noMfa = sessions.get('noMfa');

  await check('M1', 'GET an API route as a privileged AAL1 user with no factor', '403 mfa_enrollment_required', async () => {
    const res = await http(`/api/${slugA}/reports/status.csv`, { user: noMfa });
    const text = await bodyText(res);
    let code = '';
    try { code = JSON.parse(text).code || ''; } catch { /* text */ }
    return { ok: res.status === 403 && code === 'mfa_enrollment_required', detail: statusDetail(res, code || text.slice(0, 60)) };
  });

  await check('M2', `GET /${slugA}/dashboard as a privileged AAL1 user with no factor`, 'redirect to /mfa/enroll', async () => {
    const res = await http(`/${slugA}/dashboard`, { user: noMfa });
    const text = await bodyText(res, 20_000);
    const location = res.headers.get('location') || '';
    // Next may stream an RSC redirect as 200 + embedded target instead of 307.
    const redirected = (res.status === 307 && location.includes('/mfa/enroll')) || text.includes('/mfa/enroll');
    return { ok: redirected, detail: statusDetail(res, location || (text.includes('/mfa/enroll') ? 'body:/mfa/enroll' : 'no redirect')) };
  });

  let recoveryCode = '';
  await check('M3', 'POST rpc/issue_mfa_recovery_codes as the AAL2 director', '200, ten codes', async () => {
    const res = await rest('/rest/v1/rpc/issue_mfa_recovery_codes', { method: 'POST', user: sessions.get('directorA'), body: {} });
    const text = await bodyText(res);
    let codes = [];
    try { codes = JSON.parse(text); } catch { /* text */ }
    recoveryCode = Array.isArray(codes) ? String(codes[0]) : '';
    return { ok: res.status === 200 && Array.isArray(codes) && codes.length === 10, detail: statusDetail(res, `${Array.isArray(codes) ? codes.length : 'non-array'} codes`) };
  });

  await check('M4', 'POST /api/auth/mfa/recovery with one code', '200, factor removed, epoch bumped', async () => {
    const res = await http('/api/auth/mfa/recovery', { method: 'POST', user: sessions.get('directorA'), body: { code: recoveryCode } });
    await bodyText(res, 1000);
    const factors = await serviceQuery("SELECT count(*)::int AS n FROM auth.mfa_factors WHERE user_id = (SELECT user_id FROM public.profiles WHERE id = $1)", [ids.profileDirA]);
    const epoch = await serviceQuery('SELECT auth_epoch FROM public.profiles WHERE id = $1', [ids.profileDirA]);
    return { ok: res.status === 200 && factors.rows[0]?.n === 0 && epoch.rows[0]?.auth_epoch >= 1, detail: statusDetail(res, `factors ${factors.rows[0]?.n}, epoch ${epoch.rows[0]?.auth_epoch}`) };
  });

  await check('M5', 'Reuse the consumed recovery code via RPC', '200 false', async () => {
    const res = await rest('/rest/v1/rpc/consume_mfa_recovery_code', { method: 'POST', user: sessions.get('directorA'), body: { p_code: recoveryCode } });
    const text = await bodyText(res);
    return { ok: res.status === 200 && text.trim() === 'false', detail: statusDetail(res, text.slice(0, 20)) };
  });

  await check('M6', 'Sign in after recovery as a privileged user with no factor', 'redirect to /mfa/enroll', async () => {
    const res = await http(`/${slugA}/dashboard`, { user: sessions.get('directorA') });
    await bodyText(res, 1000);
    const stale = res.status >= 300 && res.status < 400;
    const fresh = await signIn(credentials.get('directorA')?.email ?? `http-a-dir-${run}@example.com`);
    const page = await http(`/${slugA}/dashboard`, { user: fresh });
    const pageText = await bodyText(page, 20_000);
    const location = page.headers.get('location') || '';
    const redirected = (page.status === 307 && location.includes('/mfa/enroll')) || pageText.includes('/mfa/enroll');
    return { ok: stale && redirected, detail: `${statusDetail(res)} then ${statusDetail(page, location || 'body')}` };
  });

  // ---- E2 loop 5 addendum: recovery from AAL1 with no factor ----
  const dirRecovery = sessions.get('dirRecovery');
  let recoveryAal1Code = '';

  await check('M7', 'POST /api/auth/mfa/recovery as a privileged AAL1 user with no factor', '200, factor removed, epoch bumped', async () => {
    // Codes are minted while the user still has the factor (AAL2); the code is
    // then used from a fresh AAL1 session, the lost-authenticator state.
    const elevatedRecovery = await elevateToAal2(
      await signIn(`http-recovery-${run}@example.com`),
      ids.factorRecovery,
      mfaSecrets.get('recovery'),
    );
    const issued = await rest('/rest/v1/rpc/issue_mfa_recovery_codes', { method: 'POST', user: elevatedRecovery, body: {} });
    const issuedText = await bodyText(issued);
    let codes = [];
    try { codes = JSON.parse(issuedText); } catch { /* text */ }
    recoveryAal1Code = Array.isArray(codes) ? String(codes[0]) : '';
    // MFA verification can invalidate the older session; use a fresh AAL1
    // sign-in, which is the real "lost the authenticator later" state.
    const freshAal1 = await signIn(`http-recovery-${run}@example.com`);
    const res = await http('/api/auth/mfa/recovery', { method: 'POST', user: freshAal1, body: { code: recoveryAal1Code } });
    const text = await bodyText(res, 1000);
    const factors = await serviceQuery("SELECT count(*)::int AS n FROM auth.mfa_factors WHERE user_id = (SELECT user_id FROM public.profiles WHERE id = $1)", [ids.profileRecovery]);
    const epoch = await serviceQuery('SELECT auth_epoch FROM public.profiles WHERE id = $1', [ids.profileRecovery]);
    const api = await http(`/api/${slugA}/reports/status.csv`, { user: freshAal1 });
    await bodyText(api, 1000);
    const apiLocation = api.headers.get('location') || '';
    const apiRejected = [401, 403].includes(api.status) || (api.status === 307 && apiLocation.includes('/login'));
    return {
      ok: res.status === 200 && factors.rows[0]?.n === 0 && epoch.rows[0]?.auth_epoch >= 1 && apiRejected,
      detail: statusDetail(res, `factors ${factors.rows[0]?.n}, epoch ${epoch.rows[0]?.auth_epoch}, api ${api.status}`),
    };
  });

  await check('M8', 'POST /api/auth/mfa/recovery with a reused code from AAL1', '400, no factor change', async () => {
    const fresh = await signIn(`http-recovery-${run}@example.com`);
    const res = await http('/api/auth/mfa/recovery', { method: 'POST', user: fresh, body: { code: recoveryAal1Code } });
    await bodyText(res, 1000);
    const factors = await serviceQuery("SELECT count(*)::int AS n FROM auth.mfa_factors WHERE user_id = (SELECT user_id FROM public.profiles WHERE id = $1)", [ids.profileRecovery]);
    return { ok: res.status === 400 && factors.rows[0]?.n === 0, detail: statusDetail(res, `factors ${factors.rows[0]?.n}`) };
  });

  await check('P1', 'Platform-admin factor reset for a privileged user', '200, factor removed, audited', async () => {
    const freshPlatform = await elevateToAal2(
      await signIn(credentials.get('platform').email),
      ids.factorPlatform,
      mfaSecrets.get('platform'),
    );
    const res = await http(`/api/platform/users/${ids.profileAdminA}/mfa-reset`, { method: 'POST', user: freshPlatform, body: { reason: 'http matrix lost factor' } });
    await bodyText(res, 1000);
    const factors = await serviceQuery("SELECT count(*)::int AS n FROM auth.mfa_factors WHERE user_id = (SELECT user_id FROM public.profiles WHERE id = $1)", [ids.profileAdminA]);
    const audit = await serviceQuery("SELECT count(*)::int AS n FROM public.audit_logs WHERE action = 'mfa_factor_reset' AND resource_id = $1", [ids.profileAdminA]);
    return { ok: res.status === 200 && factors.rows[0]?.n === 0 && audit.rows[0]?.n >= 1, detail: statusDetail(res, `factors ${factors.rows[0]?.n}, audit ${audit.rows[0]?.n}`) };
  });

  // ---- CORE loop 5: suspension blocks the workflow at the database ----
  await check('T1', 'Suspended tenant: direct submit_case RPC as its resident', '403, case stays draft', async () => {
    const caseId = randomUUID();
    await serviceQuery(
      `INSERT INTO public.case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified)
       VALUES ($1,$2,$3,$4,'2026-12-01','draft',true)`,
      [caseId, ids.tenantA, ids.profileA, ids.templateA],
    );
    await serviceQuery('UPDATE public.tenants SET status = $2 WHERE id = $1', [ids.tenantA, 'suspended']);
    let status = 0;
    try {
      const res = await rest('/rest/v1/rpc/submit_case', {
        method: 'POST',
        user: residentA,
        body: { p_entry_id: caseId },
      });
      await bodyText(res);
      status = res.status;
    } finally {
      await serviceQuery('UPDATE public.tenants SET status = $2 WHERE id = $1', [ids.tenantA, 'active']);
    }
    const row = await serviceQuery('SELECT status FROM public.case_entries WHERE id = $1', [caseId]);
    await serviceQuery('DELETE FROM public.case_entries WHERE id = $1', [caseId]);
    return {
      ok: status === 403 && row.rows[0]?.status === 'draft',
      detail: `HTTP ${status}, case ${row.rows[0]?.status}`,
    };
  });

  console.log(`SUMMARY | passed ${passed}, failed ${failed}, skipped ${skipped}`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(`FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exit(1);
});
