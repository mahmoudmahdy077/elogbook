import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  clearPricingPlansCache,
  loadPricingPlans,
  parsePricingPlans,
  PLAN_FALLBACK,
  PRICING_FETCH_TIMEOUT_MS,
  PRICING_REVALIDATE_SECONDS,
} from '../plans';

const validRow = {
  id: '1',
  name: 'Free',
  slug: 'free',
  price_monthly: 0,
  features: { max_cases: 20 },
  tenant_type: 'individual',
  max_residents: null,
};

beforeEach(() => {
  clearPricingPlansCache();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parsePricingPlans', () => {
  it('keeps valid rows and drops malformed ones', () => {
    const parsed = parsePricingPlans([
      validRow,
      { ...validRow, id: '2', price_monthly: 49.99, tenant_type: 'institution', max_residents: 10 },
      { ...validRow, id: '' },
      { ...validRow, price_monthly: -1 },
      { ...validRow, price_monthly: '9.99' },
      { ...validRow, tenant_type: 'other' },
      { ...validRow, features: [] },
      { ...validRow, max_residents: 'ten' },
      null,
    ]);
    expect(parsed).toHaveLength(2);
    expect(parsed[1]).toMatchObject({ id: '2', tenant_type: 'institution', max_residents: 10 });
  });

  it('returns an empty list for non-arrays', () => {
    expect(parsePricingPlans(null)).toEqual([]);
    expect(parsePricingPlans({})).toEqual([]);
  });
});

describe('loadPricingPlans', () => {
  it('fetches with a cached revalidate window and returns live plans', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [validRow],
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadPricingPlans();

    expect(result).toEqual({ plans: [validRow], live: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://example.supabase.co/rest/v1/subscription_plans?select=id,name,slug,price_monthly,features,tenant_type,max_residents&order=price_monthly.asc',
    );
    expect(init.headers.apikey).toBe('anon-key');
    expect(init.headers.Authorization).toBe('Bearer anon-key');
    expect(init.next).toEqual({ revalidate: PRICING_REVALIDATE_SECONDS });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('serves repeated renders from the in-process cache until it expires', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [validRow],
    });
    vi.stubGlobal('fetch', fetchMock);
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);

    const first = await loadPricingPlans();
    const second = await loadPricingPlans();
    expect(first).toEqual({ plans: [validRow], live: true });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000_000 + PRICING_REVALIDATE_SECONDS * 1000 + 1);
    await loadPricingPlans();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(PRICING_FETCH_TIMEOUT_MS).toBe(2500);
  });

  it('falls back when the REST read is not ok, empty or throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(loadPricingPlans()).resolves.toEqual({ plans: PLAN_FALLBACK, live: false });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    await expect(loadPricingPlans()).resolves.toEqual({ plans: PLAN_FALLBACK, live: false });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    await expect(loadPricingPlans()).resolves.toEqual({ plans: PLAN_FALLBACK, live: false });
  });

  it('falls back when public env is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadPricingPlans();

    expect(result).toEqual({ plans: PLAN_FALLBACK, live: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
