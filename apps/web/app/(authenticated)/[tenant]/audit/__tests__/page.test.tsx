import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({
  filters: [] as Array<[string, string, unknown]>,
  ranges: [] as Array<[number, number]>,
  logCount: null as number | null,
  fromCalls: 0,
  redirect: vi.fn(),
  tables: [] as string[],
  memberRows: [] as Array<{ user_id: string; full_name: string | null; role: string | null }>,
  logRows: [] as Array<Record<string, unknown>>,
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    h.redirect(url);
    throw new Error('NEXT_REDIRECT');
  },
}));

vi.mock('@/lib/supabase/auth', () => ({
  getAuthContext: vi.fn().mockResolvedValue({
    tenant: { slug: 'demo', id: 't-1' },
    profile: { id: 'p-dir', role: 'director', tenant_id: 't-1' },
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: () => {
    h.fromCalls += 1;
    const from = (table: string) => {
      h.tables.push(table);
      const chain: Record<string, unknown> = {};
      const pass = () => vi.fn(() => chain);
      chain.select = pass();
      chain.eq = pass();
      chain.in = pass();
      chain.order = pass();
      chain.range = vi.fn((from: number, to: number) => {
        h.ranges.push([from, to]);
        return chain;
      });
      chain.limit = pass();
      chain.gte = vi.fn((col: string, val: unknown) => {
        h.filters.push(['gte', col, val]);
        return chain;
      });
      chain.lte = vi.fn((col: string, val: unknown) => {
        h.filters.push(['lte', col, val]);
        return chain;
      });
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(
          table === 'profiles'
            ? { data: h.memberRows, error: null }
            : { data: h.logRows, error: null, count: h.logCount ?? h.logRows.length },
        ).then(resolve);
      return chain;
    };
    return Promise.resolve({ from });
  },
}));

const exportProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));
vi.mock('@/components/AuditExportUI', () => ({
  default: vi.fn((props: Record<string, unknown>) => {
    exportProps.last = props;
    return null;
  }),
}));

import AuditPage from '../page';

function renderPage(searchParams: Record<string, string> = {}) {
  return AuditPage({
    params: Promise.resolve({ tenant: 'demo' }),
    searchParams: Promise.resolve(searchParams),
  });
}

describe('AuditPage date range filters', () => {
  beforeEach(() => {
    h.filters.length = 0;
    h.ranges.length = 0;
    h.logCount = null;
    h.fromCalls = 0;
    h.redirect.mockClear();
    h.tables.length = 0;
    h.memberRows = [];
    h.logRows = [];
    exportProps.last = null;
  });

  it('passes the active trail filters to the export panel', async () => {
    const element = await renderPage({
      date_from: '2026-12-19',
      date_to: '2026-12-20',
      action_type: 'audit_export',
      resource_type: 'audit',
      user_id: '11111111-1111-4111-8111-111111111111',
      view: 'suspicious',
    });
    renderToStaticMarkup(element as ReactElement);
    expect(exportProps.last).toMatchObject({
      tenantSlug: 'demo',
      dateFrom: '2026-12-19',
      dateTo: '2026-12-20',
      actionType: 'audit_export',
      resourceType: 'audit',
      userId: '11111111-1111-4111-8111-111111111111',
      view: 'suspicious',
    });
  });

  it('forwards trail filters on the legacy CSV export redirect', async () => {
    await expect(
      renderPage({
        export: 'csv',
        date_from: '2026-12-19',
        date_to: '2026-12-20',
        action_type: 'audit_export',
        resource_type: 'audit',
        user_id: '11111111-1111-4111-8111-111111111111',
        view: 'suspicious',
      }),
    ).rejects.toThrow('NEXT_REDIRECT');
    const target = String(h.redirect.mock.calls[0][0]);
    expect(target).toContain('/api/demo/audit/export?');
    expect(target).toContain('startDate=2026-12-19');
    expect(target).toContain('endDate=2026-12-20');
    expect(target).toContain('action_type=audit_export');
    expect(target).toContain('resource_type=audit');
    expect(target).toContain('user_id=11111111-1111-4111-8111-111111111111');
    expect(target).toContain('view=suspicious');
  });

  it('expands a date-only end date to the end of that UTC day', async () => {
    await renderPage({ date_from: '2026-12-19', date_to: '2026-12-19' });
    expect(h.filters).toContainEqual(['gte', 'created_at', '2026-12-19T00:00:00.000Z']);
    expect(h.filters).toContainEqual(['lte', 'created_at', '2026-12-19T23:59:59.999Z']);
  });

  it('rejects a malformed date before querying', async () => {
    const element = await renderPage({ date_from: '19/12/2026' });
    expect(h.fromCalls).toBe(0);
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('date_from');
    expect(html).toContain('YYYY-MM-DD');
  });

  it('rejects an inverted range before querying', async () => {
    const element = await renderPage({ date_from: '2026-12-20', date_to: '2026-12-19' });
    expect(h.fromCalls).toBe(0);
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('date_from must be on or before date_to');
  });

  it('leaves the query unbounded when no dates are supplied', async () => {
    await renderPage();
    expect(h.filters.filter(([op]) => op === 'gte' || op === 'lte')).toHaveLength(0);
  });

  it('rejects a malformed user filter before querying', async () => {
    const element = await renderPage({ user_id: 'not-a-uuid' });
    expect(h.fromCalls).toBe(0);
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('user_id must be a valid UUID');
  });

  it('rejects an unknown view value before querying', async () => {
    const element = await renderPage({ view: 'everything' });
    expect(h.fromCalls).toBe(0);
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('view must be');
  });

  it('resolves actor names in the table and offers members in the user filter', async () => {
    h.memberRows = [
      { user_id: '11111111-1111-4111-8111-111111111111', full_name: 'Dr. Ada Lovelace', role: 'resident' },
      { user_id: '22222222-2222-4222-8222-222222222222', full_name: 'Dr. Grace Hopper', role: 'supervisor' },
    ];
    h.logRows = [
      {
        id: 'log-1',
        created_at: '2026-12-20T00:00:00.000Z',
        action: 'create',
        resource_type: 'case_entries',
        resource_id: 'abcdef123456',
        user_id: '11111111-1111-4111-8111-111111111111',
        ip_address: '203.0.113.5',
      },
    ];
    const element = await renderPage({ user_id: '11111111-1111-4111-8111-111111111111' });
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('Dr. Ada Lovelace');
    expect(html).toContain('Dr. Grace Hopper (supervisor)');
    expect(html).toContain('value="22222222-2222-4222-8222-222222222222"');
    expect(h.tables).toContain('audit_logs');
    expect(h.tables).toContain('profiles');
    expect(exportProps.last).toMatchObject({
      userId: '11111111-1111-4111-8111-111111111111',
    });
  });

  it('shows an honest fallback option for a filtered user outside the member list', async () => {
    const element = await renderPage({ user_id: '33333333-3333-4333-8333-333333333333' });
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('Unknown user (33333333)');
  });

  it('offers a Clear filters link back to the unfiltered audit trail when filters are active', async () => {
    h.logRows = [];
    const filtered = renderToStaticMarkup(
      (await renderPage({
        page: '3',
        date_from: '2026-12-19',
        action_type: 'audit_export',
        view: 'suspicious',
      })) as ReactElement,
    );
    expect(filtered).toContain('Clear filters');
    expect(filtered).toContain('href="/demo/audit"');

    const unfiltered = renderToStaticMarkup((await renderPage()) as ReactElement);
    expect(unfiltered).not.toContain('Clear filters');
  });

  it('offers quick date preset links that set UTC days and preserve other filters', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    try {
      const html = renderToStaticMarkup(
        (await renderPage({
          action_type: 'audit_export',
          resource_type: 'audit',
          user_id: '11111111-1111-4111-8111-111111111111',
          view: 'suspicious',
        })) as ReactElement,
      );
      expect(html).toContain('Last 7 days');
      expect(html).toContain('Last 30 days');
      expect(html).toContain(
        'href="/demo/audit?action_type=audit_export&amp;resource_type=audit&amp;user_id=11111111-1111-4111-8111-111111111111&amp;view=suspicious&amp;date_from=2026-12-15&amp;date_to=2026-12-21"',
      );
      expect(html).toContain(
        'href="/demo/audit?action_type=audit_export&amp;resource_type=audit&amp;user_id=11111111-1111-4111-8111-111111111111&amp;view=suspicious&amp;date_from=2026-11-22&amp;date_to=2026-12-21"',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a valid non-catalog action and table filter visible and selected', async () => {
    const element = await renderPage({
      action_type: 'webhook_create',
      resource_type: 'tenant_webhooks',
    });
    const html = renderToStaticMarkup(element as ReactElement);
    expect(html).toContain('value="webhook_create" selected=""');
    expect(html).toContain('webhook_create (current filter)');
    expect(html).toContain('value="tenant_webhooks" selected=""');
    expect(html).toContain('tenant_webhooks (current filter)');
  });

  it('honours a whitelisted per_page value and falls back for invalid ones', async () => {
    await renderPage({ page: '2', per_page: '50' });
    expect(h.ranges).toContainEqual([50, 99]);

    h.ranges.length = 0;
    await renderPage({ per_page: '500' });
    expect(h.ranges).toContainEqual([0, 19]);
  });

  it('keeps the chosen page size in pagination, filter and preset links', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    try {
      h.logRows = [
        {
          id: 'log-1',
          created_at: '2026-12-20T00:00:00.000Z',
          action: 'audit_export',
          resource_type: 'audit',
          resource_id: null,
          user_id: null,
          ip_address: null,
        },
      ];
      h.logCount = 120;
      const html = renderToStaticMarkup(
        (await renderPage({ per_page: '50', action_type: 'audit_export' })) as ReactElement,
      );
      expect(html).toContain('Rows per page');
      expect(html).toContain('name="per_page" value="50"');
      expect(html).toContain(
        'href="/demo/audit?page=2&amp;action_type=audit_export&amp;per_page=50"',
      );
      expect(html).toContain(
        'href="/demo/audit?action_type=audit_export&amp;per_page=50&amp;date_from=2026-12-15&amp;date_to=2026-12-21"',
      );
      expect(html).toContain('href="/demo/audit?action_type=audit_export"');
    } finally {
      vi.useRealTimers();
    }
  });
});
