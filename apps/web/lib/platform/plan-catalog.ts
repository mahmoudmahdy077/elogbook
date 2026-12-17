export interface PlanInput {
  name: string;
  slug: string;
  priceMonthly: string;
  tenantType: string;
  maxResidents: string;
  stripePriceId: string;
  featureKeys: string;
}

export interface NormalisedPlanInput {
  name: string;
  slug: string;
  price_monthly: number;
  tenant_type: 'individual' | 'institution';
  max_residents: number | null;
  stripe_price_id: string | null;
  feature_keys: string[];
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FEATURE_KEY_RE = /^[a-z][a-z0-9_]*$/;

export function slugifyPlanName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function parseFeatureKeys(raw: string): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const key = part.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

export function formatFeatureKeys(features: Record<string, unknown>): string {
  return Object.entries(features)
    .filter(([, value]) => value !== false && value !== null && value !== undefined)
    .map(([key]) => key)
    .join(', ');
}

export function mergeFeatures(
  keys: string[],
  existing: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const key of keys) {
    const previous = existing[key];
    next[key] = typeof previous === 'number' ? previous : true;
  }
  return next;
}

export function validatePlanInput(input: PlanInput): {
  error: string | null;
  value: NormalisedPlanInput;
} {
  const name = input.name.trim();
  const slug = input.slug.trim().toLowerCase();
  const priceRaw = input.priceMonthly.trim();
  const tenantType = input.tenantType.trim();
  const maxRaw = input.maxResidents.trim();
  const stripePriceId = input.stripePriceId.trim();
  const featureKeys = parseFeatureKeys(input.featureKeys);

  const empty: NormalisedPlanInput = {
    name,
    slug,
    price_monthly: 0,
    tenant_type: 'individual',
    max_residents: null,
    stripe_price_id: null,
    feature_keys: featureKeys,
  };

  if (!name) return { error: 'Plan name is required.', value: empty };
  if (name.length > 120) return { error: 'Plan name must be 120 characters or fewer.', value: empty };
  if (!slug) return { error: 'Slug is required.', value: empty };
  if (!SLUG_RE.test(slug)) {
    return { error: 'Slug must be lowercase letters and numbers with single dashes.', value: empty };
  }
  if (!priceRaw) return { error: 'Price is required.', value: empty };
  const price = Number(priceRaw);
  if (!Number.isFinite(price)) return { error: 'Price must be a number.', value: empty };
  if (price < 0) return { error: 'Price must be 0 or more.', value: empty };
  if (tenantType !== 'individual' && tenantType !== 'institution') {
    return { error: 'Tenant type is invalid.', value: empty };
  }
  let maxResidents: number | null = null;
  if (maxRaw) {
    const parsed = Number(maxRaw);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return { error: 'Max residents must be a whole number of 1 or more.', value: empty };
    }
    maxResidents = parsed;
  }
  if (featureKeys.some((key) => !FEATURE_KEY_RE.test(key))) {
    return {
      error: 'Feature keys must be lowercase snake_case words separated by commas.',
      value: empty,
    };
  }
  if (stripePriceId && !/^[A-Za-z0-9_-]+$/.test(stripePriceId)) {
    return { error: 'Stripe price ID contains invalid characters.', value: empty };
  }

  return {
    error: null,
    value: {
      name,
      slug,
      price_monthly: price,
      tenant_type: tenantType,
      max_residents: maxResidents,
      stripe_price_id: stripePriceId || null,
      feature_keys: featureKeys,
    },
  };
}
