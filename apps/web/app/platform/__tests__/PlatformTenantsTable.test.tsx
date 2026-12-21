import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PlatformTenantsTable from '../PlatformTenantsTable';

const TENANT = {
  id: 't1',
  name: 'Demo Hospital',
  slug: 'demo',
  tenant_type: 'institution',
  status: 'active',
  status_reason: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PlatformTenantsTable', () => {
  it('requires a reason then posts status with the expected updated timestamp', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        status: 'suspended',
        statusChangedAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<PlatformTenantsTable initialTenants={[TENANT]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    expect(screen.getByText('Suspend Demo Hospital')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
    expect(screen.getByRole('status').textContent).toContain('short reason');
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'nonpayment' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/platform/tenants/t1/status');
    expect(JSON.parse(String(init.body))).toEqual({
      status: 'suspended',
      reason: 'nonpayment',
      expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
    });
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Demo Hospital is now suspended'),
    );
    expect(screen.getByText('· nonpayment')).toBeTruthy();
  });

  it('requires typing the slug before archiving and shows conflict guidance', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Tenant changed since you loaded it; reload and retry' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<PlatformTenantsTable initialTenants={[TENANT]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'contract ended' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm archive' }));
    expect(screen.getByRole('status').textContent).toContain('Type the tenant slug "demo"');
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Type the tenant slug/), { target: { value: 'demo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm archive' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Reload the page before trying again'),
    );
  });

  it('filters tenants by search text and status without losing lifecycle actions', () => {
    const tenants = [
      TENANT,
      {
        ...TENANT,
        id: 't2',
        name: 'Nile Demo',
        slug: 'nile-demo',
        tenant_type: 'demo',
        status: 'suspended',
      },
      {
        ...TENANT,
        id: 't3',
        name: 'Old Archive',
        slug: 'old-archive',
        tenant_type: 'institution',
        status: 'archived',
      },
    ];
    render(<PlatformTenantsTable initialTenants={tenants} />);
    expect(screen.getByText('Showing 3 of 3 tenants')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Search tenants by name, slug or type'), {
      target: { value: 'ortho' },
    });
    expect(screen.getByText('Showing 0 of 3 tenants')).toBeTruthy();
    expect(screen.getByText('No tenants match these filters')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Search tenants by name, slug or type'), {
      target: { value: 'nile' },
    });
    expect(screen.getByText('Showing 1 of 3 tenants')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy();
    expect(screen.queryByText('Old Archive')).toBeNull();

    fireEvent.change(screen.getByLabelText('Search tenants by name, slug or type'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Filter tenants by status'), {
      target: { value: 'archived' },
    });
    expect(screen.getByText('Showing 1 of 3 tenants')).toBeTruthy();
    expect(screen.getByText('Old Archive')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });
});
