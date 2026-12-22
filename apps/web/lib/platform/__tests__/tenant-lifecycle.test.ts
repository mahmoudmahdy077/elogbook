import { describe, it, expect } from 'vitest';
import {
  buildTenantStatusRequest,
  checkLifecycleInput,
  lifecycleActionsFor,
  lifecycleErrorMessage,
  normalizeTenantStatus,
  requiresLifecycleReason,
  filterTenants,
} from '../tenant-lifecycle';

describe('tenant lifecycle helper', () => {
  it('normalizes missing or unknown statuses to active', () => {
    expect(normalizeTenantStatus(null)).toBe('active');
    expect(normalizeTenantStatus('active')).toBe('active');
    expect(normalizeTenantStatus('suspended')).toBe('suspended');
    expect(normalizeTenantStatus('archived')).toBe('archived');
  });

  it('offers the valid next actions per status', () => {
    expect(lifecycleActionsFor('active').map((a) => a.to)).toEqual(['suspended', 'archived']);
    expect(lifecycleActionsFor('suspended').map((a) => a.to)).toEqual(['active', 'archived']);
    expect(lifecycleActionsFor('archived').map((a) => a.to)).toEqual(['active']);
    expect(lifecycleActionsFor(null).map((a) => a.label)).toEqual(['Suspend', 'Archive']);
  });

  it('requires a reason for suspend and archive, not reactivate', () => {
    expect(requiresLifecycleReason('suspended')).toBe(true);
    expect(requiresLifecycleReason('archived')).toBe(true);
    expect(requiresLifecycleReason('active')).toBe(false);
  });

  it('rejects a short reason and accepts a trimmed reason', () => {
    const bad = checkLifecycleInput({
      to: 'suspended',
      reason: '  x ',
      archiveConfirmation: '',
      tenantSlug: 'demo',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('short reason');

    expect(
      checkLifecycleInput({
        to: 'suspended',
        reason: '  nonpayment  ',
        archiveConfirmation: '',
        tenantSlug: 'demo',
      }),
    ).toEqual({ ok: true, reason: 'nonpayment' });
  });

  it('requires typing the tenant slug before archiving', () => {
    const bad = checkLifecycleInput({
      to: 'archived',
      reason: 'contract ended',
      archiveConfirmation: 'DEMO',
      tenantSlug: 'demo',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('"demo"');

    const good = checkLifecycleInput({
      to: 'archived',
      reason: 'contract ended',
      archiveConfirmation: 'demo',
      tenantSlug: 'demo',
    });
    expect(good).toEqual({ ok: true, reason: 'contract ended' });
  });

  it('allows reactivation with an empty reason', () => {
    expect(
      checkLifecycleInput({
        to: 'active',
        reason: '',
        archiveConfirmation: '',
        tenantSlug: 'demo',
      }),
    ).toEqual({ ok: true, reason: null });
  });

  it('builds the API payload with optimistic concurrency token', () => {
    expect(
      buildTenantStatusRequest({
        to: 'suspended',
        reason: 'nonpayment',
        expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
      }),
    ).toEqual({
      status: 'suspended',
      expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
      reason: 'nonpayment',
    });

    expect(
      buildTenantStatusRequest({
        to: 'active',
        reason: null,
        expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
      }),
    ).not.toHaveProperty('reason');
  });

  it('maps API error statuses to plain operator messages', () => {
    expect(lifecycleErrorMessage(409)).toContain('Reload the page');
    expect(lifecycleErrorMessage(409, 'Tenant changed since you loaded it; reload and retry')).toContain(
      'Reload the page',
    );
    expect(lifecycleErrorMessage(403)).toContain('Platform operator access is required');
    expect(lifecycleErrorMessage(404)).toContain('Tenant not found');
    expect(lifecycleErrorMessage(500, 'database down')).toBe('database down');
  });

  it('filters tenants by case-insensitive name/slug/type query and normalized status', () => {
    const rows = [
      { name: 'Cairo Ortho Institute', slug: 'cairo-ortho', tenant_type: 'institution', status: 'active' },
      { name: 'Nile Demo', slug: 'nile-demo', tenant_type: 'demo', status: 'suspended' },
      { name: 'Legacy Archive', slug: 'legacy', tenant_type: 'institution', status: null },
    ];
    expect(filterTenants(rows, { query: 'ORTHO' }).map((r) => r.slug)).toEqual(['cairo-ortho']);
    expect(filterTenants(rows, { query: 'demo' }).map((r) => r.slug)).toEqual(['nile-demo']);
    expect(filterTenants(rows, { query: 'institution' }).map((r) => r.slug)).toEqual([
      'cairo-ortho',
      'legacy',
    ]);
    expect(filterTenants(rows, { status: 'suspended' }).map((r) => r.slug)).toEqual(['nile-demo']);
    expect(filterTenants(rows, { status: 'active' }).map((r) => r.slug)).toEqual([
      'cairo-ortho',
      'legacy',
    ]);
    expect(filterTenants(rows, { query: 'nile', status: 'active' })).toEqual([]);
    expect(filterTenants(rows, { query: '  ', status: '' })).toHaveLength(3);
  });
});
