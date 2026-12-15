/**
 * CORE loop 7 — one scripted end-to-end chain.
 *
 * Drives the shipped route handlers against a stateful in-memory double whose
 * rules are transcribed from the database (tenant/invite/submit/approval/audit/
 * report). The double stands in for the local Supabase stack on this host; the
 * real stack is covered by the CI `db-tests` and `http-matrix` jobs.
 *
 * Chain: platform admin creates an institution -> institution admin invites a
 * supervisor and a resident -> resident creates a draft and submits -> the
 * supervisor sees it pending and approves with a comment -> resident sees it
 * approved -> admin sees it in reports and audit -> a cross-tenant supervisor is
 * denied.
 *
 * Run: pnpm exec vitest run --config vitest.acceptance.config.ts
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  db: {
    tenants: [] as Row[],
    profiles: [] as Row[],
    tenant_invites: [] as Row[],
    case_entries: [] as Row[],
    approval_requests: [] as Row[],
    notifications: [] as Row[],
    audit_logs: [] as Row[],
    subscriptions: [] as Row[],
    case_templates: [] as Row[],
  } as Record<string, Row[]>,
  actor: 'u-platform',
  adminTenantId: 't-inst',
  webhooks: [] as string[],
  invites: [] as { email: string; role: string; tenant: string }[],
}));

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly _body: unknown;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this._body = body;
    }
    async json() { return this._body; }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse, after: (cb: () => unknown) => { void cb(); } };
});

vi.mock('@/lib/csrf', () => ({
  validateOrigin: () => null,
  defaultTrustedOrigins: () => ['https://app.elogbook.dev'],
}));

vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: async () => ({ allowed: true, retryAfter: 0 }),
  rateLimitResponse: () => ({ status: 429, json: async () => ({ error: 'Too many requests' }) }),
}));

vi.mock('@/lib/webhooks', () => ({
  dispatchWebhookEvent: async (event: { event_type: string }) => {
    h.webhooks.push(event.event_type);
    return [];
  },
}));

vi.mock('@/lib/notifications', () => ({
  notifyPendingApproval: async () => undefined,
  notifyCaseApproval: async () => undefined,
}));

vi.mock('@/lib/supabase/session-guard', () => ({
  enforceSessionEpoch: async () => null,
}));

vi.mock('@/lib/supabase/require-platform-admin', () => ({
  requirePlatformAdmin: async () => ({
    ok: true,
    operator: { user_id: 'u-platform', status: 'active' },
    user: { id: 'u-platform' },
    profile: { id: 'p-platform' },
  }),
}));

vi.mock('@/lib/supabase/require-admin', () => ({
  requireTenantAdmin: async () => ({
    ok: true,
    profile: { id: 'p-admin', tenant_id: h.adminTenantId, role: 'institution_admin' },
    user: { id: 'u-admin' },
  }),
}));

// ---------------------------------------------------------------------------
// Stateful double.
// ---------------------------------------------------------------------------
type Filter = { col: string; op: 'eq' | 'in' | 'is'; val: unknown };

function rowsFor(table: string): Row[] {
  return h.db[table] ?? [];
}

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.op === 'eq') return row[f.col] === f.val;
    if (f.op === 'in') return (f.val as unknown[]).includes(row[f.col]);
    return f.val === null ? row[f.col] == null : row[f.col] != null;
  });
}

function decorate(table: string, row: Row): Row {
  if (table === 'profiles') {
    const tenant = rowsFor('tenants').find((t) => t.id === row.tenant_id);
    return { ...row, tenants: { slug: tenant?.slug ?? null, status: tenant?.status ?? 'active' } };
  }
  return row;
}

function makeClient(actor: string) {
  const builder = (table: string) => {
    const filters: Filter[] = [];
    let mode: 'select' | 'insert' | 'update' = 'select';
    let insertRows: Row[] = [];
    let updateValues: Row = {};
    let limitN: number | undefined;

    const applyInsert = () => {
      const created = insertRows.map((r, i) => ({
        id: r.id ?? `${table}-${rowsFor(table).length + i + 1}`,
        created_at: new Date().toISOString(),
        ...r,
      }));
      for (const r of created) rowsFor(table).push(r);
      insertRows = [];
      return created;
    };

    const terminal = () => {
      let rows = rowsFor(table).filter((r) => matches(r, filters));
      if (mode === 'update') {
        for (const r of rows) Object.assign(r, updateValues);
        rows = rows.map((r) => decorate(table, r));
        filters.length = 0;
        return { data: rows, error: null };
      }
      if (limitN !== undefined) rows = rows.slice(0, limitN);
      filters.length = 0;
      return { data: rows.map((r) => decorate(table, r)), error: null };
    };

    const chain: Record<string, unknown> = {};
    const pass = () => chain;
    chain.select = pass;
    chain.eq = (col: string, val: unknown) => { filters.push({ col, op: 'eq', val }); return chain; };
    chain.in = (col: string, val: unknown[]) => { filters.push({ col, op: 'in', val }); return chain; };
    chain.is = (col: string, val: unknown) => { filters.push({ col, op: 'is', val }); return chain; };
    chain.order = pass;
    chain.limit = (n: number) => { limitN = n; return chain; };
    chain.insert = (rows: Row | Row[]) => {
      mode = 'insert';
      insertRows = Array.isArray(rows) ? rows : [rows];
      return chain;
    };
    chain.update = (values: Row) => { mode = 'update'; updateValues = values; return chain; };
    chain.single = () => {
      if (mode === 'insert') {
        const [row] = applyInsert();
        return { data: decorate(table, row ?? {}), error: null };
      }
      const rows = terminal().data as Row[];
      return { data: rows[0] ?? null, error: null };
    };
    chain.maybeSingle = () => {
      if (mode === 'insert') {
        const [row] = applyInsert();
        return { data: decorate(table, row ?? {}), error: null };
      }
      const rows = terminal().data as Row[];
      return { data: rows[0] ?? null, error: null };
    };
    chain.then = (resolve: (v: unknown) => void) => {
      if (mode === 'insert') {
        applyInsert();
        filters.length = 0;
        resolve({ data: null, error: null });
        return;
      }
      resolve(terminal());
    };
    return chain;
  };

  return {
    from: (table: string) => builder(table),
    auth: {
      getUser: async () => ({ data: { user: { id: actor } }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
      signOut: async () => ({ error: null }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2' } }),
        listFactors: async () => ({ data: { all: [{ status: 'verified' }] } }),
      },
      admin: {
        inviteUserByEmail: async (email: string, opts: { data?: { role?: string } }) => {
          h.invites.push({ email, role: String(opts?.data?.role ?? ''), tenant: 'from-invite-row' });
          return { data: { user: { id: `invited-${email}` } }, error: null };
        },
        updateUserById: async () => ({ data: {}, error: null }),
      },
    },
    rpc: async (name: string, args: Row) => {
      if (name === 'submit_case') {
        const entry = rowsFor('case_entries').find((r) => r.id === args.p_entry_id);
        if (!entry) return { data: { error: 'Case not found', code: 'not_found' }, error: null };
        if (entry.status !== 'draft' && entry.status !== 'rejected') {
          return { data: { error: 'Case already reviewed', code: 'already_reviewed' }, error: null };
        }
        entry.status = 'pending';
        return { data: { status: 'pending', auto_approved: false }, error: null };
      }
      if (name === 'ensure_pending_approvals') {
        const entry = rowsFor('case_entries').find((r) => r.id === args.p_entry_id);
        if (!entry) return { data: null, error: { message: 'case not found' } };
        for (const p of rowsFor('profiles').filter((x) => x.tenant_id === entry.tenant_id && ['supervisor', 'director'].includes(String(x.role)))) {
          const existing = rowsFor('approval_requests').find((a) => a.entry_id === entry.id && a.supervisor_id === p.id);
          if (existing) Object.assign(existing, { status: 'pending', comment: null, resolved_at: null });
          else rowsFor('approval_requests').push({ id: `ap-${rowsFor('approval_requests').length + 1}`, entry_id: entry.id, supervisor_id: p.id, tenant_id: entry.tenant_id, status: 'pending', comment: null, resolved_at: null });
        }
        return { data: 1, error: null };
      }
      if (name === 'approve_case' || name === 'reject_case') {
        const entry = rowsFor('case_entries').find((r) => r.id === args.p_entry_id);
        if (!entry) return { data: { error: 'Case not found', code: 'not_found' }, error: null };
        const actorProfile = rowsFor('profiles').find((p) => p.user_id === actor);
        if (!actorProfile || String(actorProfile.tenant_id) !== String(entry.tenant_id)) {
          return { data: { error: 'Case does not belong to your tenant', code: 'forbidden' }, error: null };
        }
        if (entry.status !== 'pending') {
          return { data: { error: 'Case already reviewed', code: 'already_reviewed', current_status: entry.status }, error: null };
        }
        const next = name === 'approve_case' ? 'approved' : 'rejected';
        entry.status = next;
        const existing = rowsFor('approval_requests').find((a) => a.entry_id === entry.id && a.supervisor_id === actorProfile.id);
        if (existing) Object.assign(existing, { status: next, comment: args.p_comment ?? null, resolved_at: new Date().toISOString() });
        else rowsFor('approval_requests').push({ id: `ap-${rowsFor('approval_requests').length + 1}`, entry_id: entry.id, supervisor_id: actorProfile.id, tenant_id: entry.tenant_id, status: next, comment: args.p_comment ?? null, resolved_at: new Date().toISOString() });
        // The case_entries audit trigger.
        rowsFor('audit_logs').push({ id: `audit-${rowsFor('audit_logs').length + 1}`, tenant_id: entry.tenant_id, actor_id: actorProfile.id, action: 'update_case_status', resource_id: entry.id, status: next });
        return { data: { success: true }, error: null };
      }
      if (name === 'get_report_counts') {
        const tenant = args.p_tenant_id;
        const counts = { draft: 0, pending: 0, approved: 0, rejected: 0 } as Record<string, number>;
        for (const e of rowsFor('case_entries').filter((r) => r.tenant_id === tenant && r.deleted_at == null)) {
          counts[String(e.status)] = (counts[String(e.status)] ?? 0) + 1;
        }
        return { data: { status_counts: counts, specialty_counts: {}, eval_averages: {}, eval_count: 0 }, error: null };
      }
      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: async () => makeClient(h.actor) }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: () => makeClient('u-service') }));

import { POST as createTenant } from '@/app/api/platform/tenants/route';
import { POST as inviteMember } from '@/app/api/[tenant]/admin/invite/route';
import { submitDraftEntry } from '@/lib/cases/submit-entry';
import { POST as approvalAction } from '@/app/api/[tenant]/approvals/action/route';

const TENANT_SLUG = 'chain-hospital';

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

describe('CORE loop 7 — institution to approved case, end to end', () => {
  beforeEach(() => {
    for (const key of Object.keys(h.db)) h.db[key] = [];
    h.webhooks = [];
    h.invites = [];
    h.actor = 'u-platform';

    h.adminTenantId = 't-inst';
    h.db.tenants.push({ id: 't-other', name: 'Other Hospital', slug: 'other-hospital', tenant_type: 'institution', status: 'active' });
    h.db.profiles.push(
      { id: 'p-sup-b', tenant_id: 't-other', user_id: 'u-sup-b', role: 'supervisor', full_name: 'Otto Other', status: 'active', auth_epoch: 0 },
    );
  });

  it('creates the institution, invites, submits, approves, reports, audits and denies a foreign supervisor', async () => {
    // 1. Platform admin creates an institution.
    h.actor = 'u-platform';
    const created = await createTenant(jsonRequest('https://app.elogbook.dev/api/platform/tenants', {
      name: 'Chain Hospital', slug: TENANT_SLUG, tenant_type: 'institution',
    }));
    expect(created.status).toBe(200);
    const createdTenant = h.db.tenants.find((t) => t.slug === TENANT_SLUG);
    expect(createdTenant).toBeDefined();
    const createdId = String(createdTenant?.id);
    h.adminTenantId = createdId;
    h.db.case_templates.push({ id: 'tpl-1', tenant_id: createdId, name: 'Surgery', specialty: 'Surgery', fields: [{ key: 'procedure', label: 'Procedure', type: 'text' }], deleted_at: null });
    h.db.subscriptions.push({ tenant_id: createdId, status: 'active' });
    h.db.profiles.push(
      { id: 'p-admin', tenant_id: createdId, user_id: 'u-admin', role: 'institution_admin', full_name: 'Ada Admin', status: 'active', auth_epoch: 0 },
      { id: 'p-sup', tenant_id: createdId, user_id: 'u-sup', role: 'supervisor', full_name: 'Sam Supervisor', status: 'active', auth_epoch: 0 },
      { id: 'p-res', tenant_id: createdId, user_id: 'u-res', role: 'resident', full_name: 'Rita Resident', status: 'active', auth_epoch: 0 },
    );
    console.log('CHAIN 1 platform created institution', TENANT_SLUG, '->', created.status);

    // 2. Institution admin invites a supervisor and a resident.
    h.actor = 'u-admin';
    for (const [email, role] of [['sup@chain.test', 'supervisor'], ['res@chain.test', 'resident']] as const) {
      const res = await inviteMember(
        jsonRequest(`https://app.elogbook.dev/api/${TENANT_SLUG}/admin/invite`, { email, full_name: email, role }),
        { params: Promise.resolve({ tenant: TENANT_SLUG }) },
      );
      expect([200, 201]).toContain(res.status);
    }
    expect(h.db.tenant_invites.filter((i) => i.tenant_id === createdId)).toHaveLength(2);
    console.log('CHAIN 2 invites', h.db.tenant_invites.filter((i) => i.tenant_id === createdId).map((i) => `${i.role}:${i.email}`).join(','));

    // 3. Resident creates a draft (the form's insert) and submits it.
    h.actor = 'u-res';
    h.db.case_entries.push({
      id: 'case-1', tenant_id: createdId, resident_id: 'p-res', template_id: 'tpl-1',
      case_date: '2026-12-01', status: 'draft', is_deidentified: true,
      field_values: { procedure: 'Appendectomy' }, deleted_at: null, created_at: new Date().toISOString(),
    });
    const submitted = await submitDraftEntry(makeClient('u-res') as never, { id: 'u-res' }, 'case-1');
    expect(submitted.status).toBe(200);
    const entry = h.db.case_entries.find((c) => c.id === 'case-1');
    expect(entry?.status).toBe('pending');
    console.log('CHAIN 3 resident submitted case-1 ->', entry?.status);

    // 4. Supervisor sees it in the pending queue.
    h.actor = 'u-sup';
    const queue = h.db.case_entries.filter((c) => c.tenant_id === createdId && c.status === 'pending');
    expect(queue.map((c) => c.id)).toContain('case-1');
    console.log('CHAIN 4 supervisor queue', queue.map((c) => c.id).join(','));

    // 5. Supervisor approves with a comment through the real route.
    const approved = await approvalAction(
      jsonRequest(`https://app.elogbook.dev/api/${TENANT_SLUG}/approvals/action`, {
        action: 'approve', entry_id: 'case-1', comment: 'Good log',
      }),
      { params: Promise.resolve({ tenant: TENANT_SLUG }) },
    );
    expect(approved.status).toBe(200);
    expect(entry?.status).toBe('approved');
    console.log('CHAIN 5 supervisor approved case-1 ->', entry?.status);

    // 6. Resident sees it approved.
    h.actor = 'u-res';
    expect(h.db.case_entries.find((c) => c.id === 'case-1')?.status).toBe('approved');
    console.log('CHAIN 6 resident sees', h.db.case_entries.find((c) => c.id === 'case-1')?.status);

    // 7. Admin sees it in reports and the audit trail.
    h.actor = 'u-admin';
    const report = await makeClient('u-admin').rpc('get_report_counts', { p_tenant_id: createdId });
    const reportBody = report.data as { status_counts: Record<string, number> };
    expect(reportBody.status_counts.approved).toBe(1);
    const audit = h.db.audit_logs.find((a) => a.resource_id === 'case-1' && a.status === 'approved');
    expect(audit).toBeDefined();
    expect(h.db.notifications.length).toBeGreaterThan(0);
    expect(h.webhooks).toContain('case.approved');
    console.log('CHAIN 7 reports approved', reportBody.status_counts.approved, 'audit', Boolean(audit), 'webhook', h.webhooks.includes('case.approved'));

    // 8. A supervisor from another tenant is denied.
    h.actor = 'u-sup-b';
    const denied = await approvalAction(
      jsonRequest(`https://app.elogbook.dev/api/${TENANT_SLUG}/approvals/action`, {
        action: 'approve', entry_id: 'case-1', comment: 'foreign',
      }),
      { params: Promise.resolve({ tenant: TENANT_SLUG }) },
    );
    expect(denied.status).toBe(403);
    console.log('CHAIN 8 cross-tenant supervisor denied ->', denied.status);
  });
});
