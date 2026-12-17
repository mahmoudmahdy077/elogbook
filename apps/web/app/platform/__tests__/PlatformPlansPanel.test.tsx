import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));

import PlatformPlansPanel, { type PlatformPlan } from '../PlatformPlansPanel';

const PLAN: PlatformPlan = {
  id: 'plan-1',
  name: 'Institution Pro',
  slug: 'institution-pro',
  price_monthly: 149.99,
  features: { ai: true, max_cases: 20 },
  tenant_type: 'institution',
  max_residents: 50,
  stripe_price_id: 'price_123',
  is_custom: false,
  custom_features: [],
};

const CUSTOM: PlatformPlan = {
  ...PLAN,
  id: 'plan-2',
  name: 'Custom Plan',
  slug: 'custom-plan',
  is_custom: true,
};

describe('PlatformPlansPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists plans, shows features, and only offers delete on custom plans', () => {
    render(<PlatformPlansPanel initialPlans={[PLAN, CUSTOM]} />);
    expect(screen.getByText('Institution Pro')).toBeTruthy();
    expect(screen.getAllByText(/Features: ai, max_cases/)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Delete Custom Plan' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete Institution Pro' })).toBeNull();
  });

  it('validates before submitting a new plan', () => {
    render(<PlatformPlansPanel initialPlans={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create plan' }));
    expect(screen.getByText('Plan name is required.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('creates a plan with merged features through the platform API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ plan: { id: 'plan-new', name: 'Plus', slug: 'plus' } }),
    });
    render(<PlatformPlansPanel initialPlans={[]} />);
    fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Plus' } });
    expect((screen.getByLabelText('Slug') as HTMLInputElement).value).toBe('plus');
    fireEvent.change(screen.getByLabelText('Monthly price (USD)'), { target: { value: '99' } });
    fireEvent.change(screen.getByLabelText(/Feature keys/), { target: { value: 'ai, pdf_export' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create plan' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/platform/plans',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
      name: 'Plus',
      slug: 'plus',
      price_monthly: 99,
      tenant_type: 'institution',
      max_residents: null,
      features: { ai: true, pdf_export: true },
    });
    expect(await screen.findByText('Plan "Plus" created.')).toBeTruthy();
  });

  it('edits an existing plan preserving numeric feature values', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    render(<PlatformPlansPanel initialPlans={[PLAN]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Institution Pro' }));
    fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Institution Pro Max' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
    expect(body).toMatchObject({
      id: 'plan-1',
      name: 'Institution Pro Max',
      features: { ai: true, max_cases: 20 },
    });
    expect(await screen.findByText('Plan "Institution Pro Max" updated.')).toBeTruthy();
  });

  it('deletes a custom plan after confirmation', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    render(<PlatformPlansPanel initialPlans={[PLAN, CUSTOM]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Custom Plan' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/platform/plans?id=plan-2',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(screen.queryByText('Custom Plan')).toBeNull();
    expect(await screen.findByText('Plan "Custom Plan" deleted.')).toBeTruthy();
  });
});
