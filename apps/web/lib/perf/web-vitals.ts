/**
 * S3-L4: real-user Web Vitals classification and sanitization.
 *
 * Thresholds mirror Google's Core Web Vitals "good / needs improvement / poor"
 * cut-offs (web.dev, fetched 2026-12-16). The browser sends only a metric
 * name, numeric value and a coarse page category; the server recomputes the
 * rating and logs structured JSON so p75 can be derived without storing
 * patient, tenant or URL identifiers.
 */

export const WEB_VITAL_NAMES = ['LCP', 'INP', 'CLS', 'TTFB', 'FCP'] as const;
export type WebVitalName = (typeof WEB_VITAL_NAMES)[number];

export type VitalRating = 'good' | 'needs-improvement' | 'poor';

export type PageCategory = 'public' | 'platform' | 'authenticated' | 'other';

export interface VitalSample {
  name: WebVitalName;
  value: number;
  rating: VitalRating;
  category: PageCategory;
}

const THRESHOLDS: Record<WebVitalName, { good: number; poor: number }> = {
  LCP: { good: 2500, poor: 4000 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  TTFB: { good: 800, poor: 1800 },
  FCP: { good: 1800, poor: 3000 },
};

const MAX_VALUE = 600_000;
const PUBLIC_PATHS = new Set(['/', '/login', '/pricing', '/privacy', '/terms', '/contact']);
const PAGE_CATEGORIES = new Set<PageCategory>(['public', 'platform', 'authenticated', 'other']);

export function isWebVitalName(value: unknown): value is WebVitalName {
  return typeof value === 'string' && (WEB_VITAL_NAMES as readonly string[]).includes(value);
}

export function rateVital(name: WebVitalName, value: number): VitalRating {
  const { good, poor } = THRESHOLDS[name];
  if (value <= good) return 'good';
  if (value <= poor) return 'needs-improvement';
  return 'poor';
}

/**
 * Reduce a browser path to a coarse category so the telemetry never carries
 * tenant slugs, case ids or patient identifiers.
 */
export function categorizePage(pathname: string): PageCategory {
  if (!pathname.startsWith('/')) return 'other';
  if (pathname.startsWith('/platform')) return 'platform';
  if (pathname.startsWith('/api/')) return 'other';
  if (
    PUBLIC_PATHS.has(pathname) ||
    pathname.startsWith('/pub/') ||
    pathname.startsWith('/p/') ||
    pathname.startsWith('/login/')
  ) {
    return 'public';
  }
  return 'authenticated';
}

/**
 * Validate an untrusted payload into a strict allowlisted sample. Extra
 * properties (including any pathname the caller tried to send) are dropped,
 * and the rating is always recomputed from the numeric value.
 */
export function sanitizeVitalSample(input: unknown): VitalSample | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const { name, value, category } = record;
  if (!isWebVitalName(name)) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_VALUE) return null;
  if (typeof category !== 'string' || !PAGE_CATEGORIES.has(category as PageCategory)) return null;
  return {
    name,
    value,
    rating: rateVital(name, value),
    category: category as PageCategory,
  };
}
