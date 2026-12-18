import { parseWebPublicEnv } from '@elogbook/env';

export interface PricingPlan {
  id: string;
  name: string;
  slug: string;
  price_monthly: number;
  features: Record<string, unknown>;
  tenant_type: 'individual' | 'institution';
  max_residents: number | null;
}

/**
 * Shown when subscription_plans is empty or unreadable (for example RLS denies
 * the anonymous read). Keeps /pricing useful instead of rendering a blank page.
 * Mirrors supabase/migrations/00005_seed_data.sql.
 */
export const PLAN_FALLBACK: PricingPlan[] = [
  {
    id: 'fallback-free',
    name: 'Free',
    slug: 'free',
    price_monthly: 0,
    features: { max_cases: 20 },
    tenant_type: 'individual',
    max_residents: null,
  },
  {
    id: 'fallback-individual',
    name: 'Individual Premium',
    slug: 'individual-premium',
    price_monthly: 9.99,
    features: { ai: true, pdf_export: true, goal_tracking: true },
    tenant_type: 'individual',
    max_residents: null,
  },
  {
    id: 'fallback-institution-basic',
    name: 'Institution Basic',
    slug: 'institution-basic',
    price_monthly: 49.99,
    features: { pdf_export: true, approval_workflow: true },
    tenant_type: 'institution',
    max_residents: 10,
  },
  {
    id: 'fallback-institution-pro',
    name: 'Institution Pro',
    slug: 'institution-pro',
    price_monthly: 149.99,
    features: { ai: true, pdf_export: true, approval_workflow: true, goal_tracking: true, audit_trail: true },
    tenant_type: 'institution',
    max_residents: 50,
  },
  {
    id: 'fallback-enterprise',
    name: 'Institution Enterprise',
    slug: 'institution-enterprise',
    price_monthly: 0,
    features: { ai: true, pdf_export: true, approval_workflow: true, goal_tracking: true, audit_trail: true, sso: true, custom_branding: true },
    tenant_type: 'institution',
    max_residents: null,
  },
];

/** Pricing plans change rarely; revalidate the cached public read every 5 minutes. */
export const PRICING_REVALIDATE_SECONDS = 300;
/** Never let a slow plan read hold up the public pricing page; fall back instead. */
export const PRICING_FETCH_TIMEOUT_MS = 2500;

let cachedResult: { expiresAt: number; result: PricingPlansResult } | null = null;
let inflight: Promise<PricingPlansResult> | null = null;

/** Clear the in-process plan cache (used by tests). */
export function clearPricingPlansCache(): void {
  cachedResult = null;
  inflight = null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate the public REST response row by row; malformed rows are dropped. */
export function parsePricingPlans(data: unknown): PricingPlan[] {
  if (!Array.isArray(data)) return [];
  const plans: PricingPlan[] = [];
  for (const row of data) {
    if (!isRecord(row)) continue;
    const { id, name, slug, price_monthly, features, tenant_type, max_residents } = row;
    if (typeof id !== 'string' || !id) continue;
    if (typeof name !== 'string' || !name) continue;
    if (typeof slug !== 'string' || !slug) continue;
    if (typeof price_monthly !== 'number' || !Number.isFinite(price_monthly) || price_monthly < 0) continue;
    if (!isRecord(features)) continue;
    if (tenant_type !== 'individual' && tenant_type !== 'institution') continue;
    if (max_residents !== null && max_residents !== undefined && (typeof max_residents !== 'number' || !Number.isFinite(max_residents))) continue;
    plans.push({
      id,
      name,
      slug,
      price_monthly,
      features,
      tenant_type,
      max_residents: typeof max_residents === 'number' ? max_residents : null,
    });
  }
  return plans;
}

export interface PricingPlansResult {
  plans: PricingPlan[];
  live: boolean;
}

/**
 * Read the public plan catalogue through the Supabase REST API with a cached
 * fetch so /pricing can be statically rendered and revalidated instead of
 * rendering and querying on every request. Falls back to list prices on any
 * missing config, network or validation failure.
 */
export async function loadPricingPlans(): Promise<PricingPlansResult> {
  const now = Date.now();
  if (cachedResult && cachedResult.expiresAt > now) return cachedResult.result;
  if (inflight) return inflight;

  inflight = fetchPricingPlans().then((result) => {
    cachedResult = { expiresAt: Date.now() + PRICING_REVALIDATE_SECONDS * 1000, result };
    return result;
  });
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

async function fetchPricingPlans(): Promise<PricingPlansResult> {
  let url: string;
  let anonKey: string;
  try {
    const publicEnv = parseWebPublicEnv(process.env);
    url = publicEnv.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, '');
    anonKey = publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  } catch (err) {
    console.error('[pricing] public Supabase env unavailable, using fallback', err instanceof Error ? err.message : err);
    return { plans: PLAN_FALLBACK, live: false };
  }

  try {
    const endpoint = `${url}/rest/v1/subscription_plans?select=id,name,slug,price_monthly,features,tenant_type,max_residents&order=price_monthly.asc`;
    const response = await fetch(endpoint, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        Accept: 'application/json',
      },
      next: { revalidate: PRICING_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(PRICING_FETCH_TIMEOUT_MS),
    } as RequestInit & { next: { revalidate: number } });
    if (!response.ok) {
      console.error('[pricing] subscription_plans read failed, using fallback', response.status);
      return { plans: PLAN_FALLBACK, live: false };
    }
    const plans = parsePricingPlans(await response.json());
    if (plans.length === 0) return { plans: PLAN_FALLBACK, live: false };
    return { plans, live: true };
  } catch (err) {
    console.error('[pricing] subscription_plans read threw, using fallback', err);
    return { plans: PLAN_FALLBACK, live: false };
  }
}
