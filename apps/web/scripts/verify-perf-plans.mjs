#!/usr/bin/env node
/**
 * E1 Loop 10 — performance evidence for the hot RLS paths.
 *
 * Seeds a synthetic tenant (10k cases, 10k approval rows, 5k storage objects,
 * 1k payments), ANALYZEs it, then runs EXPLAIN (ANALYZE, BUFFERS) as the real
 * role (authenticated + JWT claims) for the paths the app hits:
 *
 *   - resident case list
 *   - cases page query (tenant-wide newest-first join + exact count, status
 *     sort, template-name ILIKE search)
 *   - dashboard status counts, recent 5 cases, resident_counts, pending
 *     approvals and total residents (get_dashboard_data internals)
 *   - supervisor approvals inbox
 *   - institution_admin payment history
 *   - storage object sign lookup + folder listing
 *   - the lapsed-tenant INSERT policy (INSERT plan, rolled back)
 *
 * Also asserts get_dashboard_data returns resident_counts for director+ so a
 * future function replacement cannot silently drop the aggregate again.
 *
 * Tables small enough for a correct seq scan are re-planned with
 * enable_seqscan=off to show index availability; the script says so.
 * Local CI database only; every write is rolled back or confined to it.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';

const DB_URL = process.env.DB_URL;
if (!DB_URL) {
  console.error('FAIL: DB_URL is required (supabase status -o env).');
  process.exit(2);
}

const tenantId = randomUUID();
const slug = `perf-${Date.now().toString(36)}`;
const residentId = randomUUID();
const supervisorId = randomUUID();
const adminId = randomUUID();
const residentUser = randomUUID();
const supervisorUser = randomUUID();
const adminUser = randomUUID();
const caseId = randomUUID();
const templateId = randomUUID();

const client = new pg.Client({ connectionString: DB_URL });

function claims(userId, role) {
  return JSON.stringify({
    sub: userId,
    role: 'authenticated',
    app_metadata: { tenant_id: tenantId, user_role: role },
  });
}

async function plan(label, role, userId, sql, { seqOff = false, planOnlyQuota = false } = {}) {
  await client.query('BEGIN');
  try {
    await client.query('SET LOCAL statement_timeout = \'120s\'');
    if (planOnlyQuota) {
      // The quota trigger counts existing rows and would reject the probe;
      // this transaction is rolled back, restoring the trigger.
      await client.query('ALTER TABLE public.case_entries DISABLE TRIGGER trg_enforce_case_quota');
    }
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [claims(userId, role)]);
    if (seqOff) await client.query('SET LOCAL enable_seqscan = off');
    const res = await client.query(`EXPLAIN (ANALYZE, BUFFERS) ${sql}`);
    console.log(`\n=== ${label}${seqOff ? ' [enable_seqscan=off]' : ''} ===`);
    for (const row of res.rows) console.log(row['QUERY PLAN']);
  } catch (error) {
    console.error(`\n=== ${label} ===\nERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await client.query('ROLLBACK');
  }
}

async function main() {
  await client.connect();

  await client.query(
    `INSERT INTO public.tenants (id, name, slug, tenant_type, mrn_hash_salt)
     VALUES ($1, $2, $3, 'institution', encode(gen_random_bytes(32),'hex'))`,
    [tenantId, `Perf ${slug}`, slug],
  );
  for (const userId of [residentUser, supervisorUser, adminUser]) {
    await client.query(
      `INSERT INTO auth.users (id, instance_id, email) VALUES ($1, '00000000-0000-0000-0000-000000000000', $2)`,
      [userId, `${userId}@perf.example.com`],
    );
  }
  // The auth signup trigger already created a profile per user; replace them
  // with the fixture ids used by the claims below.
  await client.query('DELETE FROM public.profiles WHERE user_id = ANY($1::uuid[])', [[residentUser, supervisorUser, adminUser]]);

  await client.query(
    `INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
     VALUES (gen_random_uuid(), $1, 'perf', 'totp', 'verified', NOW(), NOW(), encode(gen_random_bytes(16),'hex'))`,
    [adminUser],
  );
  await client.query(
    `INSERT INTO public.profiles (id, tenant_id, user_id, role, full_name, status, onboarding_completed) VALUES
       ($1,$4,$5,'resident','Perf Resident','active',true),
       ($2,$4,$6,'supervisor','Perf Supervisor','active',true),
       ($3,$4,$7,'institution_admin','Perf Admin','active',true)`,
    [residentId, supervisorId, adminId, tenantId, residentUser, supervisorUser, adminUser],
  );

  await client.query(
    `INSERT INTO public.case_templates (id, tenant_id, specialty, name, fields)
     VALUES ($1, $2, 'surgery', 'Perf Template', '[]'::jsonb)`,
    [templateId, tenantId],
  );
  // SEC-002 denies approved inserts from a profile-less caller; seed the mixed
  // statuses under the supervisor identity of this fixture tenant. The quota
  // trigger counts rows on every insert and defaults to 20, so it is disabled
  // for the synthetic load only and re-enabled immediately after.
  await client.query("SELECT set_config('request.jwt.claims', $1, false)", [claims(supervisorUser, 'supervisor')]);
  await client.query('ALTER TABLE public.case_entries DISABLE TRIGGER trg_enforce_case_quota');
  await client.query(
    `INSERT INTO public.case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified, created_at, field_values)
     VALUES ($1, $2, $3, $4, CURRENT_DATE, 'pending', true, NOW(), '{}'::jsonb)`,
    [caseId, tenantId, residentId, templateId],
  );
  await client.query(
    `INSERT INTO public.case_entries (id, tenant_id, resident_id, template_id, case_date, status, is_deidentified, created_at, field_values)
     SELECT gen_random_uuid(), $1, $2, $3, CURRENT_DATE,
            (ARRAY['draft','pending','approved'])[1 + (g % 3)], true,
            NOW() - (g || ' minutes')::interval, '{}'::jsonb
       FROM generate_series(1, 9999) g`,
    [tenantId, residentId, templateId],
  );
  await client.query('ALTER TABLE public.case_entries ENABLE TRIGGER trg_enforce_case_quota');
  await client.query("SELECT set_config('request.jwt.claims', '', false)");

  await client.query(
    `INSERT INTO public.approval_requests (entry_id, tenant_id, status, requested_at)
     SELECT id, $1, 'pending', created_at
       FROM public.case_entries WHERE tenant_id = $1`,
    [tenantId],
  );

  await client.query(
    `INSERT INTO public.payments (tenant_id, amount, currency, status, created_at)
     SELECT $1, 10, 'usd', 'completed', NOW() - (g || ' minutes')::interval
       FROM generate_series(1, 1000) g`,
    [tenantId],
  );

  await client.query(
    `INSERT INTO storage.objects (id, bucket_id, name)
     SELECT gen_random_uuid(), 'case-attachments', $1 || '/case-' || (g % 200) || '/file-' || g || '.pdf'
       FROM generate_series(1, 5000) g`,
    [slug],
  );

  await client.query('ANALYZE public.case_entries');
  await client.query('ANALYZE public.approval_requests');
  await client.query('ANALYZE public.payments');
  await client.query('ANALYZE storage.objects');
  await client.query('ANALYZE public.subscriptions');
  await client.query('ANALYZE public.tenants');

  await plan(
    'case list (resident, own rows, newest first)',
    'resident', residentUser,
    `SELECT id, status, created_at FROM public.case_entries
      WHERE tenant_id = '${tenantId}' AND resident_id = '${residentId}' AND deleted_at IS NULL
      ORDER BY created_at DESC LIMIT 25`,
  );
  await plan(
    'cases page list (supervisor, tenant-wide newest first, join template)',
    'supervisor', supervisorUser,
    `SELECT ce.id, ce.case_date, ce.status, ce.resident_id, ct.name, ct.specialty
       FROM public.case_entries ce
       JOIN public.case_templates ct ON ct.id = ce.template_id
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL
      ORDER BY ce.created_at DESC LIMIT 20 OFFSET 0`,
  );
  await plan(
    'cases page exact count (supervisor, join template)',
    'supervisor', supervisorUser,
    `SELECT count(*)
       FROM public.case_entries ce
       JOIN public.case_templates ct ON ct.id = ce.template_id
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL`,
  );
  await plan(
    'cases page status sort (supervisor, join template, status ASC)',
    'supervisor', supervisorUser,
    `SELECT ce.id, ce.case_date, ce.status, ce.resident_id, ct.name, ct.specialty
       FROM public.case_entries ce
       JOIN public.case_templates ct ON ct.id = ce.template_id
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL
      ORDER BY ce.status ASC LIMIT 20 OFFSET 0`,
  );
  await plan(
    'cases page template-name search (supervisor, ILIKE leading wildcard)',
    'supervisor', supervisorUser,
    `SELECT ce.id, ce.case_date, ce.status, ce.resident_id, ct.name, ct.specialty
       FROM public.case_entries ce
       JOIN public.case_templates ct ON ct.id = ce.template_id
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL
        AND ct.name ILIKE '%perf%'
      ORDER BY ce.created_at DESC LIMIT 20 OFFSET 0`,
  );
  await plan(
    'dashboard status counts (supervisor, tenant)',
    'supervisor', supervisorUser,
    `SELECT status, count(*) FROM public.case_entries
      WHERE tenant_id = '${tenantId}' AND deleted_at IS NULL GROUP BY status`,
  );
  await plan(
    'dashboard RPC recent 5 cases (supervisor, join template)',
    'supervisor', supervisorUser,
    `SELECT ce.id, ce.case_date, ce.status, ct.name AS template_name,
            ct.specialty AS template_specialty, ce.created_at
       FROM public.case_entries ce
       JOIN public.case_templates ct ON ct.id = ce.template_id
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL
      ORDER BY ce.created_at DESC LIMIT 5`,
  );
  await plan(
    'dashboard RPC resident_counts (director, tenant-wide group by resident)',
    'director', adminUser,
    `SELECT ce.resident_id, count(*) AS total,
            count(*) FILTER (WHERE ce.status = 'approved') AS approved
       FROM public.case_entries ce
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL
      GROUP BY ce.resident_id`,
  );
  await plan(
    'dashboard RPC pending approvals (supervisor, badge count)',
    'supervisor', supervisorUser,
    `SELECT count(*) FROM public.case_entries
      WHERE tenant_id = '${tenantId}' AND status = 'pending' AND deleted_at IS NULL`,
  );
  await plan(
    'dashboard RPC total residents (supervisor, profiles count)',
    'supervisor', supervisorUser,
    `SELECT count(*) FROM public.profiles
      WHERE tenant_id = '${tenantId}' AND role = 'resident'`,
  );
  await plan(
    'approvals inbox (supervisor, pending, newest first)',
    'supervisor', supervisorUser,
    `SELECT id, entry_id, requested_at FROM public.approval_requests
      WHERE tenant_id = '${tenantId}' AND status = 'pending' ORDER BY requested_at DESC LIMIT 50`,
  );
  await plan(
    'payment history (institution_admin, newest first)',
    'institution_admin', adminUser,
    `SELECT id, amount, status, created_at FROM public.payments
      WHERE tenant_id = '${tenantId}' ORDER BY created_at DESC LIMIT 50`,
  );
  await plan(
    'storage sign lookup (resident, exact object path)',
    'resident', residentUser,
    `SELECT id, name FROM storage.objects
      WHERE bucket_id = 'case-attachments' AND name = '${slug}/case-0/file-1.pdf'`,
  );
  await plan(
    'storage folder listing (resident, case prefix)',
    'resident', residentUser,
    `SELECT id, name FROM storage.objects
      WHERE bucket_id = 'case-attachments' AND name LIKE '${slug}/case-0/%' ORDER BY name LIMIT 100`,
  );
  await plan(
    'lapsed INSERT policy (resident draft insert)',
    'resident', residentUser,
    `INSERT INTO public.case_entries (tenant_id, resident_id, template_id, case_date, status, is_deidentified)
     VALUES ('${tenantId}', '${residentId}', '${templateId}', CURRENT_DATE, 'draft', true)`,
    { planOnlyQuota: true },
  );

  // Index-availability checks for tables the planner may seq-scan at this size.
  await plan(
    'cases page list with seqscan disabled',
    'supervisor', supervisorUser,
    `SELECT ce.id, ce.case_date, ce.status, ce.resident_id, ct.name, ct.specialty
       FROM public.case_entries ce
       JOIN public.case_templates ct ON ct.id = ce.template_id
      WHERE ce.tenant_id = '${tenantId}' AND ce.deleted_at IS NULL
      ORDER BY ce.created_at DESC LIMIT 20 OFFSET 0`,
    { seqOff: true },
  );
  await plan(
    'tenant layout pending badge with seqscan disabled',
    'supervisor', supervisorUser,
    `SELECT count(*) FROM public.case_entries
      WHERE tenant_id = '${tenantId}' AND status = 'pending' AND deleted_at IS NULL`,
    { seqOff: true },
  );
  await plan(
    'approvals inbox with seqscan disabled',
    'supervisor', supervisorUser,
    `SELECT id FROM public.approval_requests
      WHERE tenant_id = '${tenantId}' AND status = 'pending' ORDER BY requested_at DESC LIMIT 50`,
    { seqOff: true },
  );
  await plan(
    'payments with seqscan disabled',
    'institution_admin', adminUser,
    `SELECT id FROM public.payments
      WHERE tenant_id = '${tenantId}' ORDER BY created_at DESC LIMIT 50`,
    { seqOff: true },
  );
  await plan(
    'subscriptions latest row with seqscan disabled',
    'resident', residentUser,
    `SELECT s.status FROM public.subscriptions s
      WHERE s.tenant_id = '${tenantId}' ORDER BY s.created_at DESC LIMIT 1`,
    { seqOff: true },
  );

  await checkDashboardResidentCounts();

  await client.end();
  console.log(`\nPERF SUMMARY | tenant ${tenantId} | 10000 cases, 10000 approvals, 5000 storage objects, 1000 payments`);
}

async function checkDashboardResidentCounts() {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL statement_timeout = '120s'");
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [claims(adminUser, 'director')]);
    const res = await client.query(
      'SELECT public.get_dashboard_data($1, $2, $3) AS data',
      [tenantId, adminId, 'director'],
    );
    const counts = res.rows[0]?.data?.resident_counts;
    const row = Array.isArray(counts) ? counts.find((c) => c.resident_id === residentId) : undefined;
    // Fixture: 1 seeded pending row + generate_series(1, 9999) where g % 3 === 2 is approved.
    const expectedApproved = 3333;
    if (!Array.isArray(counts) || !row || Number(row.total) !== 10000 || Number(row.approved) !== expectedApproved) {
      console.error('\n=== dashboard resident_counts contract ===');
      console.error(`FAIL: expected resident_counts with total=10000 approved=${expectedApproved}; got ${JSON.stringify(counts)}`);
      process.exitCode = 1;
    } else {
      console.log('\n=== dashboard resident_counts contract ===');
      console.log(`OK: director received resident_counts total=10000 approved=${expectedApproved}`);
    }
  } catch (error) {
    console.error('\n=== dashboard resident_counts contract ===');
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await client.query('ROLLBACK');
  }
}

main().catch(async (error) => {
  console.error(`FAIL: ${error instanceof Error ? error.stack || error.message : String(error)}`);
  try { await client.end(); } catch { /* ignore */ }
  process.exit(1);
});
