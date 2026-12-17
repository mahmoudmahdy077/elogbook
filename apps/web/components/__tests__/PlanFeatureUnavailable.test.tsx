import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PlanFeatureUnavailable from '../PlanFeatureUnavailable';

describe('PlanFeatureUnavailable', () => {
  it('names the feature and plan and links back to admin', () => {
    const html = renderToStaticMarkup(
      <PlanFeatureUnavailable tenantSlug="demo" featureLabel="Webhooks" />,
    );
    expect(html).toContain('Webhooks is not included in your current plan');
    expect(html).toContain('Institution Enterprise');
    expect(html).toContain('/demo/admin');
  });

  it('does not render any save controls', () => {
    const html = renderToStaticMarkup(
      <PlanFeatureUnavailable tenantSlug="demo" featureLabel="SCIM Provisioning" />,
    );
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<form');
  });
});
