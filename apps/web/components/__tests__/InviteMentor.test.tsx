import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/components/Toast', () => ({
  useToast: () => ({ show: vi.fn() }),
}));

import InviteMentor from '../InviteMentor';

describe('InviteMentor', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers only roles the invite API accepts and explains promotions', () => {
    render(<InviteMentor tenantSlug="demo" />);
    const options = Array.from(screen.getByLabelText('Role').querySelectorAll('option')).map(
      (o) => o.getAttribute('value'),
    );
    expect(options).toEqual(['resident', 'supervisor']);
    expect(screen.getByText(/promoting a supervisor after they enrol MFA/i)).toBeTruthy();
  });

  it('shows per-address reasons when a bulk invite fails', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, message: 'Invitation sent to a@x.org' }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: async () => ({ error: 'Invitation email could not be sent: SMTP not configured' }),
      });
    render(<InviteMentor tenantSlug="demo" />);
    fireEvent.click(screen.getByRole('button', { name: 'Bulk import' }));
    fireEvent.change(screen.getByLabelText('Email list'), {
      target: { value: 'a@x.org\nb@x.org\nnot-an-email' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Import 2 users/i }));

    expect(await screen.findByText('Successfully invited 1 user')).toBeTruthy();
    expect(await screen.findByText(/b@x\.org: Invitation email could not be sent/)).toBeTruthy();
    expect(screen.getByText(/not-an-email \(invalid address\)/)).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});
