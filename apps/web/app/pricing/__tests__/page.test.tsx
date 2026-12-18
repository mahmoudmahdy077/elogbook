import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('@/lib/pricing/plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pricing/plans')>();
  return { ...actual, loadPricingPlans: vi.fn() };
});

import { loadPricingPlans, PLAN_FALLBACK } from '@/lib/pricing/plans';

const mockedLoad = vi.mocked(loadPricingPlans);

describe('pricing page — UXW-001', () => {
  beforeEach(() => {
    cleanup();
    mockedLoad.mockReset();
  });

  it('renders 5 live plan cards', { timeout: 10000 }, async () => {
    mockedLoad.mockResolvedValue({
      live: true,
      plans: [
        { id: '1', name: 'Free', slug: 'free', price_monthly: 0, features: { max_cases: 20 }, tenant_type: 'individual', max_residents: null },
        { id: '2', name: 'Individual Premium', slug: 'individual-premium', price_monthly: 9.99, features: { ai: true }, tenant_type: 'individual', max_residents: null },
        { id: '3', name: 'Institution Basic', slug: 'institution-basic', price_monthly: 49.99, features: { max_residents: 10 }, tenant_type: 'institution', max_residents: 10 },
        { id: '4', name: 'Institution Pro', slug: 'institution-pro', price_monthly: 149.99, features: { max_residents: 50, ai: true }, tenant_type: 'institution', max_residents: 50 },
        { id: '5', name: 'Enterprise', slug: 'enterprise', price_monthly: 0, features: { custom: true }, tenant_type: 'institution', max_residents: null },
      ],
    });
    const { default: PricingPage } = await import('../page');
    render(await PricingPage());
    expect(screen.getAllByTestId('plan-card')).toHaveLength(5);
    expect(screen.queryByTestId('pricing-fallback-note')).toBeNull();
    expect(screen.getAllByRole('link', { name: /sign up/i }).length).toBeGreaterThan(0);
  });

  it('still renders fallback list prices without the live note when the read fails', { timeout: 10000 }, async () => {
    mockedLoad.mockResolvedValue({ live: false, plans: PLAN_FALLBACK });
    const { default: PricingPage } = await import('../page');
    render(await PricingPage());
    expect(screen.getAllByTestId('plan-card')).toHaveLength(PLAN_FALLBACK.length);
    expect(screen.getByTestId('pricing-fallback-note')).toBeTruthy();
    expect(screen.getByText('Free')).toBeTruthy();
  });
});
