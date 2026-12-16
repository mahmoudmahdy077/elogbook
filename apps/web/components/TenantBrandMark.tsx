import { APP_NAME } from '@elogbook/shared';
import type { ParsedBranding } from '@/lib/tenant-branding';

/**
 * Tenant brand mark for the web shell (S1-L2).
 *
 * Renders an allowlisted https logo from `parseBranding` and the institution
 * display name when configured; otherwise the platform EL mark and name.
 * Values are already validated by `parseBranding` (https-only URL, bounded
 * plain text), so nothing unsafe reaches the DOM.
 */
export default function TenantBrandMark({
  branding,
  compact = false,
}: {
  branding?: ParsedBranding | null;
  compact?: boolean;
}) {
  const logoUrl = branding?.logoUrl ?? null;
  const name = branding?.institutionName?.trim() || APP_NAME;

  return (
    <>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={compact ? name : ''}
          className="h-8 w-8 rounded-lg object-contain flex-shrink-0"
        />
      ) : (
        <span className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
          EL
        </span>
      )}
      {!compact && (
        <span className="font-heading font-semibold text-base text-text-primary tracking-tight truncate">
          {name}
        </span>
      )}
    </>
  );
}
