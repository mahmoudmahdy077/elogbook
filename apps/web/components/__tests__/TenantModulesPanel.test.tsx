import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TenantModulesPanel from '../TenantModulesPanel';
import { defaultTenantModules } from '@/lib/tenant/modules';

describe('TenantModulesPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves a disabled module through the modules API', async () => {
    const initial = { ...defaultTenantModules(), benchmarks: false };
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, modules: { ...initial, reflections: false } }),
    });
    render(<TenantModulesPanel tenantSlug="demo" initialModules={defaultTenantModules()} />);

    const benchmarks = screen.getByLabelText('Benchmarks') as HTMLInputElement;
    expect(benchmarks.checked).toBe(true);
    fireEvent.click(screen.getByLabelText('Reflections'));

    fireEvent.click(screen.getByText('Save module settings'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/modules',
        expect.objectContaining({ method: 'PUT' }),
      );
    });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(sent.modules.reflections).toBe(false);
    expect(sent.modules.benchmarks).toBe(true);
    expect(await screen.findByText('Module settings saved.')).toBeTruthy();
  });

  it('shows the server error when saving is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Insufficient permissions' }),
    });
    render(<TenantModulesPanel tenantSlug="demo" initialModules={defaultTenantModules()} />);
    fireEvent.click(screen.getByText('Save module settings'));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Insufficient permissions',
    );
  });
});
