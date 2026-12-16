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
});
