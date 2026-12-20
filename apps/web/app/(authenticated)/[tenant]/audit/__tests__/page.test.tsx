import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({
  filters: [] as Array<[string, string, unknown]>,
  fromCalls: 0,
  redirect: vi.fn(),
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
    const chain: Record<string, unknown> = {};
    const pass = () => vi.fn(() => chain);
    chain.select = pass();
    chain.eq = pass();
    chain.in = pass();
    chain.order = pass();
    chain.range = pass();
    chain.gte = vi.fn((col: string, val: unknown) => {
      h.filters.push(['gte', col, val]);
      return chain;
    });
    chain.lte = vi.fn((col: string, val: unknown) => {
      h.filters.push(['lte', col, val]);
      return chain;
    });
    chain.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
    return Promise.resolve({ from: () => chain });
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
    h.fromCalls = 0;
    h.redirect.mockClear();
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
});
