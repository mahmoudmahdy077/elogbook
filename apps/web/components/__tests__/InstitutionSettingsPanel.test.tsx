import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import InstitutionSettingsPanel from '../InstitutionSettingsPanel';

describe('InstitutionSettingsPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves the trimmed institution name through the settings API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, settings: { name: 'Cairo University Hospital', slug: 'demo' } }),
    });
    render(<InstitutionSettingsPanel tenantSlug="demo" initialName="Old Name" />);

    fireEvent.change(screen.getByLabelText('Institution name'), {
      target: { value: '  Cairo   University Hospital ' },
    });
    fireEvent.click(screen.getByText('Save changes'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/settings',
        expect.objectContaining({ method: 'PUT' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      name: 'Cairo University Hospital',
    });
    expect(await screen.findByText(/Institution name saved/)).toBeTruthy();
  });

  it('validates locally and does not call the API for a one-character name', async () => {
    render(<InstitutionSettingsPanel tenantSlug="demo" initialName="Old Name" />);
    fireEvent.change(screen.getByLabelText('Institution name'), { target: { value: ' A ' } });
    fireEvent.click(screen.getByText('Save changes'));
    expect(await screen.findByText('Institution name must be at least 2 characters.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the server error when the save is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Insufficient permissions' }),
    });
    render(<InstitutionSettingsPanel tenantSlug="demo" initialName="Old Name" />);
    fireEvent.click(screen.getByText('Save changes'));
    expect(await screen.findByText('Insufficient permissions')).toBeTruthy();
  });
});
