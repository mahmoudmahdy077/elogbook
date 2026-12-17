import { describe, it, expect } from 'vitest';
import {
  validatePlanInput,
  parseFeatureKeys,
  mergeFeatures,
  formatFeatureKeys,
  slugifyPlanName,
  type PlanInput,
} from '../plan-catalog';

const base: PlanInput = {
  name: 'Institution Pro',
  slug: 'institution-pro',
  priceMonthly: '149.99',
  tenantType: 'institution',
  maxResidents: '50',
  stripePriceId: '',
  featureKeys: 'ai, pdf_export',
};

describe('validatePlanInput', () => {
  it('accepts a valid plan and returns normalised values', () => {
    const result = validatePlanInput(base);
    expect(result.error).toBeNull();
    expect(result.value).toEqual({
      name: 'Institution Pro',
      slug: 'institution-pro',
      price_monthly: 149.99,
      tenant_type: 'institution',
      max_residents: 50,
      stripe_price_id: null,
      feature_keys: ['ai', 'pdf_export'],
    });
  });

  it('requires name, slug, price and tenant type', () => {
    expect(validatePlanInput({ ...base, name: '  ' }).error).toBe('Plan name is required.');
    expect(validatePlanInput({ ...base, slug: '' }).error).toBe('Slug is required.');
    expect(validatePlanInput({ ...base, priceMonthly: '' }).error).toBe('Price is required.');
    expect(validatePlanInput({ ...base, tenantType: 'other' }).error).toBe('Tenant type is invalid.');
  });

  it('rejects malformed slugs and negative or non-numeric prices', () => {
    expect(validatePlanInput({ ...base, slug: 'Bad Slug' }).error).toMatch(/lowercase letters/);
    expect(validatePlanInput({ ...base, priceMonthly: '-1' }).error).toBe('Price must be 0 or more.');
    expect(validatePlanInput({ ...base, priceMonthly: 'abc' }).error).toBe('Price must be a number.');
  });

  it('validates max residents and feature keys', () => {
    expect(validatePlanInput({ ...base, maxResidents: '0' }).error).toBe('Max residents must be a whole number of 1 or more.');
    expect(validatePlanInput({ ...base, maxResidents: '1.5' }).error).toBe('Max residents must be a whole number of 1 or more.');
    expect(validatePlanInput({ ...base, maxResidents: '' }).value.max_residents).toBeNull();
    expect(validatePlanInput({ ...base, featureKeys: 'ai, 1bad' }).error).toMatch(/Feature keys/);
  });

  it('passes a stripe price id and treats blanks as null', () => {
    expect(validatePlanInput({ ...base, stripePriceId: 'price_123' }).value.stripe_price_id).toBe('price_123');
    expect(validatePlanInput({ ...base, stripePriceId: '   ' }).value.stripe_price_id).toBeNull();
  });
});

describe('feature helpers', () => {
  it('parses, dedupes and formats comma/newline separated feature keys', () => {
    expect(parseFeatureKeys('ai, pdf_export\nai  goal_tracking')).toEqual(['ai', 'pdf_export', 'goal_tracking']);
    expect(parseFeatureKeys('')).toEqual([]);
    expect(formatFeatureKeys({ ai: true, max_cases: 20, sso: false })).toBe('ai, max_cases');
  });

  it('merges keys while preserving existing non-boolean values', () => {
    expect(mergeFeatures(['ai', 'max_cases'], { ai: false, max_cases: 20, old: true })).toEqual({
      ai: true,
      max_cases: 20,
    });
  });

  it('slugifies a plan name', () => {
    expect(slugifyPlanName('  Institution Enterprise Plus! ')).toBe('institution-enterprise-plus');
  });
});
