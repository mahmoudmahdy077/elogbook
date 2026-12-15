/**
 * CORE loop 1 — executable acceptance test for the case lifecycle.
 *
 * This drives the shipped server code (the shared submit core and the approval
 * route) against a stateful in-memory double whose rules are transcribed from
 * the SQL that owns them:
 *   - submit_case: status in ('draft','rejected'), tenant match, reopen
 *     rejected -> draft -> pending, subscription gate
 *     (20261201000400_e1_case_status_guard.sql)
 *   - approve_case / reject_case: role from profile, same tenant, pending only,
 *     already_reviewed otherwise (same migration)
 *
 * CORE loop 2 turned the rejected leg green (the edit page accepts a rejected
 * case and saving it returns the row to draft). CORE loop 3 turned the
 * verification leg green: the route reads the approval row set, so a case with
 * existing approval history answers 400 and inserts nothing.
 *
 * Run: pnpm exec vitest run --config vitest.acceptance.config.ts
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

type Entry = {
  id: string;
  tenant_id: string;
  resident_id: string;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  deleted_at: null;
  case_date: string;
  field_values: Record<string, unknown>;
  is_deidentified: boolean;
  template_id: string;
  created_at: string;
  case_templates?: { name: string; specialty: string; fields: Record<string, unknown>[] };
};

type Approval = {
  id: string;
  entry_id: string;
  supervisor_id: string;
  tenant_id: string;
  status: string;
  comment: string | null;
  resolved_at: string | null;
};

const h = vi.hoisted(() => ({
  entries: [] as Entry[],
  approvals: [] as Approval[],
  notifications: [] as Record<string, unknown>[],
  supervisors: [] as Record<string, unknown>[],
  profile: {} as Record<string, unknown>,
  forceMultiRow: false,
  webhooks: [] as string[],
  server: null as unknown,
  admin: null as unknown,
}));

vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly _body: unknown;
    readonly headers: Headers;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this._body = body;
      this.headers = new Headers(init?.headers);
    }
    async json() { return this._body; }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return {
    NextResponse: MockNextResponse,
    after: (cb: () => unknown) => { void cb(); },
  };
});

vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error('NOT_FOUND'); },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ tenant: 'demo' }),
}));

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

vi.mock('@/lib/supabase/auth', () => ({
  getAuthContext: async () => ({
    tenant: { slug: (h.profile.tenants as { slug: string }).slug },
    profile: { id: h.profile.id, role: h.profile.role },
  }),
}));

vi.mock('@/components/Toast', () => ({
  useToast: () => ({ show: vi.fn() }),
  ToastProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ from: () => ({}), auth: {} }),
}));

// ---------------------------------------------------------------------------
// Stateful double. Filters are applied at terminal time, like PostgREST.
// ---------------------------------------------------------------------------
type Filter = { col: string; op: 'eq' | 'in' | 'is'; val: unknown };

function rowsFor(table: string): Record<string, unknown>[] {
  if (table === 'case_entries') return h.entries as unknown as Record<string, unknown>[];
  if (table === 'approval_requests') return h.approvals as unknown as Record<string, unknown>[];
  if (table === 'notifications') return h.notifications;
  if (table === 'profiles') return h.supervisors;
  return [];
}

function matches(row: Record<string, unknown>, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.op === 'eq') return row[f.col] === f.val;
    if (f.op === 'in') return (f.val as unknown[]).includes(row[f.col]);
    return f.val === null ? row[f.col] == null : row[f.col] != null;
  });
}

function makeClient(profile: Record<string, unknown>) {
  function builder(table: string) {
    const filters: Filter[] = [];
    let mode: 'select' | 'insert' | 'update' = 'select';
    let insertRows: Record<string, unknown>[] = [];
    let updateValues: Record<string, unknown> = {};
    let limitN: number | undefined;

    const materializeInsert = () => {
      const next = insertRows.map((r, i) => ({
        id: r.id ?? `${table}-${h.entries.length}-${h.approvals.length}-${i}`,
        requested_at: new Date().toISOString(),
        ...r,
      }));
      for (const r of next) rowsFor(table).push(r);
      insertRows = [];
      return { data: next, error: null };
    };

    const terminal = () => {
      let rows = rowsFor(table).filter((r) => matches(r, filters));
      if (limitN !== undefined) rows = rows.slice(0, limitN);
      if (mode === 'update') {
        for (const r of rows) Object.assign(r, updateValues);
        filters.length = 0;
        return { data: rows, error: null };
      }
      filters.length = 0;
      return { data: rows, error: null };
    };

    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: (rows: Record<string, unknown> | Record<string, unknown>[]) => {
        mode = 'insert';
        insertRows = Array.isArray(rows) ? rows : [rows];
        return chain;
      },
      update: (values: Record<string, unknown>) => {
        mode = 'update';
        updateValues = values;
        return chain;
      },
      eq: (col: string, val: unknown) => { filters.push({ col, op: 'eq', val }); return chain; },
      in: (col: string, val: unknown[]) => { filters.push({ col, op: 'in', val }); return chain; },
      is: (col: string, val: unknown) => { filters.push({ col, op: 'is', val }); return chain; },
      limit: (n: number) => { limitN = n; return chain; },
      order: () => chain,
      single: () => {
        if (mode === 'insert') {
          filters.length = 0;
          return { data: materializeInsert().data[0] ?? null, error: null };
        }
        if (table === 'profiles') {
          filters.length = 0;
          return { data: profile, error: null };
        }
        const rows = terminal().data as Record<string, unknown>[];
        return { data: rows[0] ?? null, error: null };
      },
      maybeSingle: () => {
        if (mode === 'insert') {
          filters.length = 0;
          return { data: materializeInsert().data[0] ?? null, error: null };
        }
        if (table === 'approval_requests' && h.forceMultiRow) {
          filters.length = 0;
          return {
            data: null,
            error: {
              code: 'PGRST116',
              message: 'JSON object requested, multiple (or no) rows returned',
            },
          };
        }
        if (table === 'subscriptions') {
          filters.length = 0;
          return { data: { status: 'active' }, error: null };
        }
        if (table === 'profiles') {
          filters.length = 0;
          return { data: profile, error: null };
        }
        const rows = terminal().data as Record<string, unknown>[];
        return { data: rows[0] ?? null, error: null };
      },
      then: (resolve: (v: unknown) => void) => {
        if (mode === 'insert') {
          filters.length = 0;
          resolve(materializeInsert());
          return;
        }
        resolve(terminal());
      },
    };
    return chain;
  }

  return {
    from: (table: string) => builder(table),
    auth: {
      getUser: async () => ({ data: { user: { id: 'u-1' } }, error: null }),
      getSession: async () => ({ data: { session: { access_token: 'jwt' } }, error: null }),
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      const entry = h.entries.find((e) => e.id === (args.p_entry_id as string));
      if (!entry) return { data: { error: 'Case not found', code: 'not_found' }, error: null };

      if (name === 'submit_case') {
        if (entry.tenant_id !== profile.tenant_id) {
          return { data: null, error: { message: 'cross-tenant submit denied' } };
        }
        if (entry.status !== 'draft' && entry.status !== 'rejected') {
          return { data: null, error: { message: 'case is not a draft or rejected' } };
        }
        if (entry.status === 'rejected') entry.status = 'draft';
        entry.status = 'pending';
        return { data: { status: 'pending', auto_approved: false }, error: null };
      }

      if (name === 'ensure_pending_approvals') {
        // CORE loop 3: reset/create one pending row per supervisor.
        for (const supervisor of h.supervisors as { id: string }[]) {
          const existing = h.approvals.find(
            (a) => a.entry_id === entry.id && a.supervisor_id === supervisor.id,
          );
          if (existing) {
            existing.status = 'pending';
            existing.comment = null;
            existing.resolved_at = null;
          } else {
            h.approvals.push({
              id: `ap-${h.approvals.length + 1}`,
              entry_id: entry.id,
              supervisor_id: supervisor.id,
              tenant_id: entry.tenant_id,
              status: 'pending',
              comment: null,
              resolved_at: null,
            });
          }
        }
        return { data: h.supervisors.length, error: null };
      }

      if (name === 'approve_case' || name === 'reject_case') {
        const role = profile.role as string;
        if (!['supervisor', 'director', 'institution_admin', 'admin'].includes(role)) {
          return { data: { error: 'Insufficient permissions', code: 'forbidden' }, error: null };
        }
        if (entry.tenant_id !== profile.tenant_id) {
          return { data: { error: 'Case does not belong to your tenant', code: 'forbidden' }, error: null };
        }
        if (entry.status !== 'pending') {
          return { data: { error: 'Case already reviewed', code: 'already_reviewed' }, error: null };
        }
        entry.status = name === 'approve_case' ? 'approved' : 'rejected';
        const existing = h.approvals.find(
          (a) => a.entry_id === entry.id && a.supervisor_id === profile.id,
        );
        if (existing) {
          existing.status = entry.status;
          existing.comment = (args.p_comment as string | null) ?? existing.comment;
          existing.resolved_at = new Date().toISOString();
        } else {
          h.approvals.push({
            id: `ap-${h.approvals.length + 1}`,
            entry_id: entry.id,
            supervisor_id: String(profile.id),
            tenant_id: entry.tenant_id,
            status: entry.status,
            comment: (args.p_comment as string | null) ?? null,
            resolved_at: new Date().toISOString(),
          });
        }
        return { data: { success: true }, error: null };
      }

      return { data: null, error: { message: `unknown rpc ${name}` } };
    },
  };
}

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => h.server,
}));
vi.mock('@/lib/supabase/admin', () => ({
  createServiceRoleClient: () => h.admin,
}));

// Imported after the mocks above.
import { submitDraftEntry } from '@/lib/cases/submit-entry';
import { POST as approvalAction } from '@/app/api/[tenant]/approvals/action/route';
import { POST as requestVerification } from '@/app/(authenticated)/[tenant]/cases/[id]/request-verification/route';
import CaseEditPage from '@/app/(authenticated)/[tenant]/cases/[id]/edit/page';

function seedDraft(id = 'c1', overrides: Partial<Entry> = {}): Entry {
  const entry: Entry = {
    id,
    tenant_id: 't-demo',
    resident_id: 'p-res',
    status: 'draft',
    deleted_at: null,
    case_date: '2026-12-01',
    field_values: { procedure: 'Appendectomy' },
    is_deidentified: false,
    template_id: 'tpl-1',
    created_at: new Date().toISOString(),
    case_templates: {
      name: 'General Surgery',
      specialty: 'Surgery',
      fields: [{ key: 'procedure', label: 'Procedure', type: 'text' }],
    },
    ...overrides,
  };
  h.entries.push(entry);
  return entry;
}

const RESIDENT = {
  id: 'p-res',
  tenant_id: 't-demo',
  role: 'resident',
  full_name: 'Rita Resident',
  status: 'active',
  tenants: { slug: 'demo' },
};

const SUPERVISOR = {
  id: 'p-sup',
  tenant_id: 't-demo',
  role: 'supervisor',
  full_name: 'Sam Supervisor',
  status: 'active',
  tenants: { slug: 'demo' },
};

function approvalRequest(body: unknown): Request {
  return new Request('https://app.elogbook.dev/api/demo/approvals/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://app.elogbook.dev' },
    body: JSON.stringify(body),
  });
}

describe('CORE acceptance — case lifecycle', () => {
  beforeEach(() => {
    cleanup();
    h.entries = [];
    h.approvals = [];
    h.notifications = [];
    h.webhooks = [];
    h.forceMultiRow = false;
    h.profile = { ...RESIDENT };
    h.supervisors = [{ ...SUPERVISOR }];
    h.server = makeClient(h.profile);
    h.admin = makeClient(h.profile);
  });

  it('resident drafts, submits, supervisor approves', async () => {
    // Step 1 — resident creates a draft (the form writes this row under RLS).
    const entry = seedDraft('c1');

    // Step 2 — submit through the shared server core.
    const submitted = await submitDraftEntry(
      h.server as never,
      { id: 'u-1' },
      entry.id,
    );
    expect(submitted).toEqual({ status: 200, body: { success: true } });
    expect(entry.status).toBe('pending');
    expect(h.approvals).toHaveLength(1);
    expect(h.approvals[0].status).toBe('pending');

    // Step 3 — supervisor approves through the real route.
    h.profile = { ...SUPERVISOR };
    h.server = makeClient(h.profile);

    const res = await approvalAction(
      approvalRequest({ action: 'approve', entry_id: 'c1', comment: 'Good log' }),
      { params: Promise.resolve({ tenant: 'demo' }) },
    );
    expect(res.status).toBe(200);
    expect(entry.status).toBe('approved');
    expect(h.notifications).toHaveLength(1);
    expect(h.webhooks).toContain('case.approved');
  });

  it('second case is rejected, and the resident must be able to correct and resubmit it', async () => {
    const entry = seedDraft('c2', { status: 'pending' });
    h.approvals.push({
      id: 'ap-seed',
      entry_id: 'c2',
      supervisor_id: 'p-sup',
      tenant_id: 't-demo',
      status: 'pending',
      comment: null,
      resolved_at: null,
    });

    h.profile = { ...SUPERVISOR };
    h.server = makeClient(h.profile);

    const rejected = await approvalAction(
      approvalRequest({ action: 'reject', entry_id: 'c2', comment: 'Missing consent' }),
      { params: Promise.resolve({ tenant: 'demo' }) },
    );
    expect(rejected.status).toBe(200);
    expect(entry.status).toBe('rejected');

    // The resident opens the edit page to fix the case before resubmitting.
    // RED at this head: the page renders "Only draft cases can be edited."
    h.profile = { ...RESIDENT };
    h.server = makeClient(h.profile);

    const page = await (CaseEditPage as unknown as (props: {
      params: Promise<{ tenant: string; id: string }>;
    }) => Promise<ReactElement>)({ params: Promise.resolve({ tenant: 'demo', id: 'c2' }) });
    render(page);
    expect(screen.getByRole('button', { name: /save changes/i })).toBeInTheDocument();

    cleanup();

    // Resubmit through the shared core: the server already supports this.
    const resubmitted = await submitDraftEntry(
      h.server as never,
      { id: 'u-1' },
      'c2',
    );
    expect(resubmitted.status).toBe(200);
    expect(entry.status).toBe('pending');
  });

  it('a cross-tenant supervisor is denied the approval action', async () => {
    const entry = seedDraft('c3', { status: 'pending' });
    h.approvals.push({
      id: 'ap-3',
      entry_id: entry.id,
      supervisor_id: 'p-other',
      tenant_id: 't-demo',
      status: 'pending',
      comment: null,
      resolved_at: null,
    });

    h.profile = {
      id: 'p-other',
      tenant_id: 't-other',
      role: 'supervisor',
      full_name: 'Otto Other',
      status: 'active',
      tenants: { slug: 'other' },
    };
    h.server = makeClient(h.profile);

    const res = await approvalAction(
      approvalRequest({ action: 'approve', entry_id: 'c3' }),
      { params: Promise.resolve({ tenant: 'demo' }) },
    );
    expect(res.status).toBe(403);
    expect(entry.status).toBe('pending');
  });

  it('request-verification does not duplicate rows when the case already has approval history', async () => {
    const entry = seedDraft('c4', { status: 'approved' });
    h.approvals.push(
      {
        id: 'ap-4a',
        entry_id: entry.id,
        supervisor_id: 'p-sup',
        tenant_id: 't-demo',
        status: 'approved',
        comment: null,
        resolved_at: new Date().toISOString(),
      },
      {
        id: 'ap-4b',
        entry_id: entry.id,
        supervisor_id: 'p-sup-2',
        tenant_id: 't-demo',
        status: 'pending',
        comment: null,
        resolved_at: null,
      },
    );
    h.forceMultiRow = true;

    h.profile = { ...RESIDENT };
    h.server = makeClient(h.profile);
    h.admin = makeClient(SUPERVISOR);
    const before = h.approvals.length;

    const res = await requestVerification(
      new Request('https://app.elogbook.dev/demo/cases/c4/request-verification', {
        method: 'POST',
        headers: { Origin: 'https://app.elogbook.dev' },
      }),
      { params: Promise.resolve({ tenant: 'demo', id: 'c4' }) },
    );

    // CORE loop 3: the row-set read answers 400 instead of swallowing a
    // multi-row error and inserting a second set of pending rows.
    expect(res.status).toBe(400);
    expect(h.approvals.length).toBe(before);
  });
});
