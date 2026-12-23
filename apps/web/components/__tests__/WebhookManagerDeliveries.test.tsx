import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WebhookManager from '../WebhookManager';
import { deliveryPresetLinks } from '@/lib/webhooks/deliveries';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const WH = '33333333-3333-4333-8333-333333333333';
const baseWebhook = {
  id: WH,
  url: 'https://example.org/hook',
  events: ['case.approved'],
  is_active: true,
  description: 'Slack notifications',
  created_at: '2026-12-17T00:00:00.000Z',
  last_sent: null,
  last_status: null,
  last_succeeded: null,
};

const deliveries = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    webhookId: WH,
    eventType: 'case.approved',
    statusCode: 200,
    succeeded: true,
    attemptedAt: '2026-12-18T01:00:00.000Z',
    completedAt: '2026-12-18T01:00:01.000Z',
    redeliverable: true,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    webhookId: '44444444-4444-4444-8444-444444444444',
    eventType: 'case.rejected',
    statusCode: 500,
    succeeded: false,
    attemptedAt: '2026-12-18T00:30:00.000Z',
    completedAt: '2026-12-18T00:30:01.000Z',
  },
];

beforeEach(() => vi.clearAllMocks());

describe('WebhookManager recent deliveries', () => {
  it('renders recent attempts with webhook label, event and outcome', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries}
        deliveryEventOptions={['case.approved', 'case.rejected']}
      />,
    );
    expect(screen.getByText('Recent deliveries')).toBeTruthy();
    expect(screen.getAllByText('case.approved').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Delivered (200)')).toBeTruthy();
    expect(screen.getAllByText('case.rejected').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Failed (500)')).toBeTruthy();
    expect(screen.getAllByText('Deleted webhook').length).toBeGreaterThanOrEqual(2);
  });

  it('renders a server-driven filter form with the active URL values', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(0, 1)}
        deliveryFilters={{ webhookId: WH, onlyDeleted: false, outcome: 'failed', eventType: 'case.approved', from: null, to: null }}
        deliveryEventOptions={['case.approved', 'case.submitted']}
      />,
    );
    const form = screen.getByRole('form', { name: 'Filter recent deliveries' });
    expect(form.getAttribute('method')).toBe('get');
    expect(form.getAttribute('action')).toBe('/demo/admin/webhooks');
    expect((screen.getByLabelText('Filter by webhook') as HTMLSelectElement).value).toBe(WH);
    expect((screen.getByLabelText('Filter by result') as HTMLSelectElement).value).toBe('failed');
    expect((screen.getByLabelText('Filter by event') as HTMLSelectElement).value).toBe('case.approved');
    expect(screen.getByRole('button', { name: 'Apply filters' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Clear filters' }).getAttribute('href')).toBe(
      '/demo/admin/webhooks',
    );
    expect(screen.getByText(/1 matching recorded attempts/)).toBeTruthy();
  });

  it('offers the deleted webhook filter and selects it when active', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(1, 2)}
        deliveryFilters={{ webhookId: null, onlyDeleted: true, outcome: 'all', eventType: null, from: null, to: null }}
      />,
    );
    expect((screen.getByLabelText('Filter by webhook') as HTMLSelectElement).value).toBe('__deleted__');
    expect(screen.queryByRole('link', { name: 'Clear filters' })).toBeTruthy();
  });

  it('shows an honest empty state when filters match nothing and keeps the form', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[]}
        deliveryFilters={{ webhookId: null, onlyDeleted: false, outcome: 'failed', eventType: 'case.approved', from: null, to: null }}
      />,
    );
    expect(screen.getByText('No deliveries match these filters.')).toBeTruthy();
    expect(screen.getByRole('form', { name: 'Filter recent deliveries' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Clear filters' })).toBeTruthy();
  });

  it('shows an empty state when there are no deliveries', () => {
    render(<WebhookManager tenantSlug="demo" initialWebhooks={[baseWebhook]} recentDeliveries={[]} />);
    expect(screen.getByText('No deliveries recorded yet.')).toBeTruthy();
  });

  it('shows the load error honestly', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[]}
        recentDeliveriesError="permission denied"
      />,
    );
    expect(screen.getByText(/Recent deliveries could not be loaded: permission denied/)).toBeTruthy();
  });

  it('renders newer/older page links only when adjacent pages exist', () => {
    const { rerender } = render(
      <WebhookManager tenantSlug="demo" initialWebhooks={[baseWebhook]} recentDeliveries={deliveries} />,
    );
    expect(screen.queryByRole('navigation', { name: 'Recent deliveries pages' })).toBeNull();

    rerender(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries}
        recentDeliveriesPage={2}
        recentDeliveriesHasNext
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Recent deliveries pages' });
    expect(nav).toBeTruthy();
    expect(screen.getByText('Page 2')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Newer deliveries/ }).getAttribute('href')).toBe(
      '/demo/admin/webhooks',
    );
    expect(screen.getByRole('link', { name: /Older deliveries/ }).getAttribute('href')).toBe(
      '/demo/admin/webhooks?page=3',
    );
    expect(screen.getByText(/Page 2: 2 recorded attempts/)).toBeTruthy();
  });

  it('keeps the newer link on an empty older page and hides older link at the end', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[]}
        recentDeliveriesPage={4}
      />,
    );
    expect(screen.getByRole('link', { name: /Newer deliveries/ }).getAttribute('href')).toBe(
      '/demo/admin/webhooks?page=3',
    );
    expect(screen.queryByRole('link', { name: /Older deliveries/ })).toBeNull();
  });
  it('offers redeliver only for stored attempts with an active webhook', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[
          deliveries[0],
          { ...deliveries[0], id: '55555555-5555-4555-8555-555555555555', redeliverable: false },
        ]}
      />,
    );
    expect(screen.getAllByRole('button', { name: /Redeliver/ })).toHaveLength(1);
  });

  it('posts a redelivery request and shows the endpoint result', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, status: 200, body: 'OK' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[deliveries[0]]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Redeliver case.approved/ }));
    await waitFor(() => {
      expect(screen.getByText(/Status 200: ✓ Redelivered — OK/)).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/demo/admin/webhooks/redeliver',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ delivery_id: deliveries[0].id }),
      }),
    );
    vi.unstubAllGlobals();
  });

  it('renders a muted response excerpt only when present', () => {
    const { rerender } = render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[
          { ...deliveries[0], responseExcerpt: '{"ok":true,"token":[redacted]}' },
          deliveries[1],
        ]}
      />,
    );
    expect(screen.getByText('Response: {"ok":true,"token":[redacted]}')).toBeTruthy();
    expect(screen.getAllByText(/^Response: /)).toHaveLength(1);

    rerender(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[deliveries[1]]}
      />,
    );
    expect(screen.queryByText(/^Response: /)).toBeNull();
  });

  it('does not render any request body content in recent deliveries', () => {
    const withRequestBody = {
      ...deliveries[0],
      responseExcerpt: 'accepted',
      request_body: '{"secret":"should-not-render"}',
    };
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={[withRequestBody]}
      />,
    );
    expect(screen.getByText('Response: accepted')).toBeTruthy();
    expect(screen.queryByText(/should-not-render/)).toBeNull();
  });

  it('preserves filters in newer and older pagination links', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(0, 1)}
        recentDeliveriesPage={2}
        recentDeliveriesHasNext
        deliveryFilters={{ webhookId: WH, onlyDeleted: false, outcome: 'failed', eventType: 'case.approved', from: null, to: null }}
      />,
    );
    expect(screen.getByRole('link', { name: /Newer deliveries/ }).getAttribute('href')).toBe(
      `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved`,
    );
    expect(screen.getByRole('link', { name: /Older deliveries/ }).getAttribute('href')).toBe(
      `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved&page=3`,
    );
  });

  it('renders date inputs with active URL bounds and preserves them across pages', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(0, 1)}
        recentDeliveriesPage={2}
        recentDeliveriesHasNext
        deliveryFilters={{
          webhookId: null,
          onlyDeleted: false,
          outcome: 'all',
          eventType: null,
          from: '2026-12-01',
          to: '2026-12-18',
        }}
      />,
    );
    expect((screen.getByLabelText('Filter from date') as HTMLInputElement).value).toBe('2026-12-01');
    expect((screen.getByLabelText('Filter to date') as HTMLInputElement).value).toBe('2026-12-18');
    expect(screen.getByRole('link', { name: /Newer deliveries/ }).getAttribute('href')).toBe(
      '/demo/admin/webhooks?from=2026-12-01&to=2026-12-18',
    );
    expect(screen.getByRole('link', { name: /Older deliveries/ }).getAttribute('href')).toBe(
      '/demo/admin/webhooks?from=2026-12-01&to=2026-12-18&page=3',
    );
  });

  it('renders an Export CSV link carrying the active filters (no page param)', () => {
    const { rerender } = render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries}
        recentDeliveriesPage={3}
      />,
    );
    const link = screen.getByRole('link', { name: 'Export CSV' });
    expect(link.getAttribute('href')).toBe('/api/demo/admin/webhooks/deliveries/export');
    expect(link.getAttribute('title')).toContain('5,000');

    rerender(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(0, 1)}
        recentDeliveriesPage={2}
        deliveryFilters={{
          webhookId: null,
          onlyDeleted: true,
          outcome: 'failed',
          eventType: 'case.approved',
          from: '2026-12-01',
          to: '2026-12-18',
        }}
      />,
    );
    expect(screen.getByRole('link', { name: 'Export CSV' }).getAttribute('href')).toBe(
      '/api/demo/admin/webhooks/deliveries/export?webhook=__deleted__&result=failed&event=case.approved&from=2026-12-01&to=2026-12-18',
    );
  });

  it('renders quick UTC date preset links that preserve filters and reset the page', () => {
    const filters = {
      webhookId: WH,
      onlyDeleted: false,
      outcome: 'failed' as const,
      eventType: 'case.approved',
      from: '2026-01-01',
      to: '2026-01-31',
    };
    const presetLinks = deliveryPresetLinks('demo', filters, new Date('2026-12-21T12:00:00.000Z'));
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(0, 1)}
        recentDeliveriesPage={3}
        recentDeliveriesHasNext
        deliveryFilters={filters}
        deliveryPresetLinks={presetLinks}
      />,
    );
    const ranges = screen.getByLabelText('Quick date ranges');
    expect(ranges.textContent).toContain('Quick range (UTC):');
    expect(screen.getByRole('link', { name: 'Last 7 days' }).getAttribute('href')).toBe(
      `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved&from=2026-12-15&to=2026-12-21`,
    );
    expect(screen.getByRole('link', { name: 'Last 30 days' }).getAttribute('href')).toBe(
      `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved&from=2026-11-22&to=2026-12-21`,
    );
    expect(screen.getByRole('link', { name: 'Last 7 days' }).getAttribute('href')).not.toContain('page=');
    // Existing form inputs and clear behaviour are unchanged.
    expect((screen.getByLabelText('Filter from date') as HTMLInputElement).value).toBe('2026-01-01');
    expect((screen.getByLabelText('Filter to date') as HTMLInputElement).value).toBe('2026-01-31');
    expect(screen.getByRole('link', { name: 'Clear filters' }).getAttribute('href')).toBe(
      '/demo/admin/webhooks',
    );
  });

  it('computes preset links itself when the server prop is omitted', () => {
    render(
      <WebhookManager
        tenantSlug="demo"
        initialWebhooks={[baseWebhook]}
        recentDeliveries={deliveries.slice(0, 1)}
      />,
    );
    expect(screen.getByRole('link', { name: 'Last 7 days' }).getAttribute('href')).toMatch(
      /^\/demo\/admin\/webhooks\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
    );
    expect(screen.getByRole('link', { name: 'Last 30 days' })).toBeTruthy();
  });
});
