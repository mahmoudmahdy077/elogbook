import { describe, it, expect } from 'vitest';
import {
  WEB_VITAL_NAMES,
  categorizePage,
  isWebVitalName,
  rateVital,
  sanitizeVitalSample,
} from '@/lib/perf/web-vitals';

describe('web vitals classification', () => {
  it('rates LCP against Core Web Vitals thresholds', () => {
    expect(rateVital('LCP', 2000)).toBe('good');
    expect(rateVital('LCP', 2500)).toBe('good');
    expect(rateVital('LCP', 2501)).toBe('needs-improvement');
    expect(rateVital('LCP', 4500)).toBe('poor');
  });

  it('rates INP, CLS and TTFB', () => {
    expect(rateVital('INP', 150)).toBe('good');
    expect(rateVital('INP', 350)).toBe('needs-improvement');
    expect(rateVital('INP', 600)).toBe('poor');
    expect(rateVital('CLS', 0.05)).toBe('good');
    expect(rateVital('CLS', 0.2)).toBe('needs-improvement');
    expect(rateVital('CLS', 0.3)).toBe('poor');
    expect(rateVital('TTFB', 500)).toBe('good');
    expect(rateVital('TTFB', 1000)).toBe('needs-improvement');
    expect(rateVital('TTFB', 2000)).toBe('poor');
  });

  it('maps page paths to coarse categories without retaining identifiers', () => {
    expect(categorizePage('/')).toBe('public');
    expect(categorizePage('/pricing')).toBe('public');
    expect(categorizePage('/login')).toBe('public');
    expect(categorizePage('/login/sso')).toBe('public');
    expect(categorizePage('/pub/institution-handbook')).toBe('public');
    expect(categorizePage('/p/cairo-hospital/about-us')).toBe('public');
    expect(categorizePage('/platform')).toBe('platform');
    expect(categorizePage('/platform/pages/abc')).toBe('platform');
    expect(categorizePage('/demo/dashboard')).toBe('authenticated');
    expect(categorizePage('/demo/cases/123')).toBe('authenticated');
    expect(categorizePage('/api/health')).toBe('other');
  });

  it('accepts only allowlisted metric names', () => {
    expect(WEB_VITAL_NAMES).toEqual(['LCP', 'INP', 'CLS', 'TTFB', 'FCP']);
    expect(isWebVitalName('LCP')).toBe(true);
    expect(isWebVitalName('FID')).toBe(false);
    expect(isWebVitalName('evil')).toBe(false);
  });

  it('sanitizes a client sample and recomputes rating server-side', () => {
    const sample = sanitizeVitalSample({
      name: 'LCP',
      value: 3100,
      rating: 'good',
      category: 'authenticated',
      pathname: '/demo/cases/secret-patient',
      extra: 'drop-me',
    });
    expect(sample).toEqual({
      name: 'LCP',
      value: 3100,
      rating: 'needs-improvement',
      category: 'authenticated',
    });
    expect(JSON.stringify(sample)).not.toContain('secret-patient');
  });

  it('rejects malformed samples and out-of-range values', () => {
    expect(sanitizeVitalSample(null)).toBeNull();
    expect(sanitizeVitalSample([])).toBeNull();
    expect(sanitizeVitalSample({ name: 'FID', value: 10, category: 'public' })).toBeNull();
    expect(sanitizeVitalSample({ name: 'LCP', value: Number.NaN, category: 'public' })).toBeNull();
    expect(sanitizeVitalSample({ name: 'LCP', value: -1, category: 'public' })).toBeNull();
    expect(sanitizeVitalSample({ name: 'LCP', value: 1e9, category: 'public' })).toBeNull();
    expect(sanitizeVitalSample({ name: 'LCP', value: 1000, category: 'tenant-x' })).toBeNull();
  });
});
