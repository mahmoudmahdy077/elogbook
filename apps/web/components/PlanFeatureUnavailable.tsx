import Link from 'next/link';

interface PlanFeatureUnavailableProps {
  tenantSlug: string;
  featureLabel: string;
  planName?: string;
}

/**
 * Honest unavailable state for Enterprise-only admin integrations when the
 * tenant's active plan does not include the feature (S1-L4). Matches the
 * API's 503 plan gate instead of rendering a manager that cannot save.
 */
export default function PlanFeatureUnavailable({
  tenantSlug,
  featureLabel,
  planName = 'Institution Enterprise',
}: PlanFeatureUnavailableProps) {
  return (
    <div className="panel p-6">
      <h2 className="text-lg font-heading font-semibold mb-2">
        {featureLabel} is not included in your current plan
      </h2>
      <p className="text-sm text-text-muted mb-4">
        {featureLabel} is available on the {planName} plan. The settings API
        enforces the same plan gate, so nothing can be saved until the
        institution is subscribed to a plan that includes it.
      </p>
      <Link
        href={`/${tenantSlug}/admin`}
        className="text-sm font-medium text-fg-primary hover:underline"
      >
        Back to Admin
      </Link>
    </div>
  );
}
