export const TENANT_LIFECYCLE_STATUSES = ['active', 'suspended', 'archived'] as const;

export type TenantLifecycleStatus = (typeof TENANT_LIFECYCLE_STATUSES)[number];

export interface TenantLifecycleAction {
  to: TenantLifecycleStatus;
  label: string;
  destructive: boolean;
}

export function normalizeTenantStatus(status: string | null | undefined): TenantLifecycleStatus {
  return status === 'suspended' || status === 'archived' ? status : 'active';
}

export function lifecycleActionsFor(status: string | null | undefined): TenantLifecycleAction[] {
  switch (normalizeTenantStatus(status)) {
    case 'active':
      return [
        { to: 'suspended', label: 'Suspend', destructive: false },
        { to: 'archived', label: 'Archive', destructive: true },
      ];
    case 'suspended':
      return [
        { to: 'active', label: 'Reactivate', destructive: false },
        { to: 'archived', label: 'Archive', destructive: true },
      ];
    case 'archived':
      return [{ to: 'active', label: 'Reactivate', destructive: false }];
  }
}

export function requiresLifecycleReason(to: TenantLifecycleStatus): boolean {
  return to === 'suspended' || to === 'archived';
}

export function checkLifecycleInput(input: {
  to: TenantLifecycleStatus;
  reason: string;
  archiveConfirmation: string;
  tenantSlug: string;
}): { ok: true; reason: string | null } | { ok: false; error: string } {
  const reason = input.reason.trim();
  if (requiresLifecycleReason(input.to) && reason.length < 3) {
    return {
      ok: false,
      error:
        input.to === 'suspended'
          ? 'Add a short reason (at least 3 characters) so the audit trail explains the suspension.'
          : 'Add a short reason (at least 3 characters) so the audit trail explains the archive.',
    };
  }
  if (input.to === 'archived' && input.archiveConfirmation.trim() !== input.tenantSlug) {
    return {
      ok: false,
      error: `Type the tenant slug "${input.tenantSlug}" exactly to confirm archiving.`,
    };
  }
  return { ok: true, reason: reason || null };
}

export function buildTenantStatusRequest(input: {
  to: TenantLifecycleStatus;
  reason: string | null;
  expectedUpdatedAt: string;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    status: input.to,
    expectedUpdatedAt: input.expectedUpdatedAt,
  };
  if (input.reason) body.reason = input.reason;
  return body;
}

export function lifecycleErrorMessage(status: number, serverError?: string): string {
  if (status === 409) {
    return serverError
      ? `${serverError} Reload the page before trying again.`
      : 'Tenant changed since you loaded it. Reload the page before trying again.';
  }
  if (status === 403) return serverError ?? 'Platform operator access is required.';
  if (status === 404) return serverError ?? 'Tenant not found. Reload the page.';
  return serverError ?? 'Could not change tenant status. Nothing was saved.';
}

export interface TenantDirectoryRow {
  name: string;
  slug: string;
  tenant_type: string;
  status?: string | null;
}

/**
 * Client-side directory filter for the platform tenants table: case-insensitive
 * match on name, slug or type, plus an optional normalized status filter.
 */
export function filterTenants<T extends TenantDirectoryRow>(
  tenants: T[],
  filters: { query?: string; status?: TenantLifecycleStatus | '' },
): T[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  const status = filters.status ?? '';
  return tenants.filter((tenant) => {
    if (status && normalizeTenantStatus(tenant.status) !== status) return false;
    if (!query) return true;
    return (
      tenant.name.toLowerCase().includes(query) ||
      tenant.slug.toLowerCase().includes(query) ||
      tenant.tenant_type.toLowerCase().includes(query)
    );
  });
}
