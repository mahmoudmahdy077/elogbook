import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const getUser = vi.fn();
const from = vi.fn();
const createServerSupabase = vi.fn(async () => ({
  auth: { getUser },
  from,
}));
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock('@/lib/supabase/server', () => ({ createServerSupabase }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/lib/pricing/plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pricing/plans')>();
  return { ...actual, loadPricingPlans: vi.fn() };
});

import { loadPricingPlans, PLAN_FALLBACK } from '@/lib/pricing/plans';

const mockedLoad = vi.mocked(loadPricingPlans);

describe('landing page public plan strip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: null } });
  });

  afterEach(() => {
    cleanup();
  });

  it('uses the cached public plan loader without opening a database query for anonymous visitors', async () => {
    mockedLoad.mockResolvedValue({
      live: true,
      plans: [
        { ...PLAN_FALLBACK[0], name: 'Free Live' },
        { ...PLAN_FALLBACK[1], name: 'Institution Live' },
      ],
    });
    const { default: HomePage } = await import('../page');
    render(await HomePage());

    expect(createServerSupabase).toHaveBeenCalledTimes(1);
    expect(from).not.toHaveBeenCalled();
    expect(mockedLoad).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('pricing-strip').textContent).toContain('Free Live');
    expect(screen.getByTestId('pricing-strip').textContent).toContain('Institution Live');
  });

  it('keeps the two-line fallback strip when the public plan read falls back', async () => {
    mockedLoad.mockResolvedValue({ live: false, plans: PLAN_FALLBACK });
    const { default: HomePage } = await import('../page');
    render(await HomePage());

    const strip = screen.getByTestId('pricing-strip');
    expect(strip.textContent).toContain('Free');
    expect(strip.textContent).toContain('Institution');
    expect(strip.textContent).toContain('coming');
    expect(mockedLoad).toHaveBeenCalledTimes(1);
  });

  it('still redirects an authenticated visitor to their tenant dashboard', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    const single = vi.fn(async () => ({
      data: { tenants: { slug: 'demo' } },
      error: null,
    }));
    from.mockReturnValue({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ single })),
      })),
    });
    const { default: HomePage } = await import('../page');

    await expect(HomePage()).rejects.toThrow('NEXT_REDIRECT:/demo/dashboard');
    expect(redirect).toHaveBeenCalledWith('/demo/dashboard');
    expect(mockedLoad).not.toHaveBeenCalled();
  });

  it('renders the landing page when the session read throws', async () => {
    createServerSupabase.mockRejectedValueOnce(new Error('no cookies'));
    mockedLoad.mockResolvedValue({ live: false, plans: PLAN_FALLBACK });
    const { default: HomePage } = await import('../page');
    render(await HomePage());
    expect(screen.getByTestId('hero')).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });
});
