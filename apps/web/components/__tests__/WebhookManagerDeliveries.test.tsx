import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import WebhookManager from '../WebhookManager';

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
    render(<WebhookManager tenantSlug="demo" initialWebhooks={[baseWebhook]} recentDeliveries={deliveries} />);
    expect(screen.getByText('Recent deliveries')).toBeTruthy();
    expect(screen.getAllByText('case.approved').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Delivered (200)')).toBeTruthy();
    expect(screen.getByText('case.rejected')).toBeTruthy();
    expect(screen.getByText('Failed (500)')).toBeTruthy();
    expect(screen.getByText('Deleted webhook')).toBeTruthy();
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
});
