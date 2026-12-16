import type { ParsedBranding } from '@/lib/tenant-branding';

/**
 * Footer line carrying the tenant's saved white-label footer text (S1-L2).
 * Renders nothing when no footer text is configured.
 */
export default function TenantBrandFooter({ branding }: { branding?: ParsedBranding | null }) {
  const text = branding?.footerText?.trim();
  if (!text) return null;
  return (
    <footer className="mt-8 border-t border-border pt-4 text-center text-xs text-text-muted">
      {text}
    </footer>
  );
}
