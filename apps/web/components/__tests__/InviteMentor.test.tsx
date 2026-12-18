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

  it('sends one batch request and shows per-address reasons when a bulk invite fails', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        invited: ['a@x.org'],
        failed: [{ email: 'b@x.org', error: 'Invitation email could not be sent: SMTP not configured' }],
        message: 'Invited 1 of 2 users',
      }),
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
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      role: string;
      emails: Array<{ email: string; full_name: string }>;
    };
    expect(body.role).toBe('resident');
    expect(body.emails).toEqual([
      { email: 'a@x.org', full_name: 'a' },
      { email: 'b@x.org', full_name: 'b' },
    ]);
  });

  it('chunks large bulk imports into 50-address requests', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { emails: Array<{ email: string }> };
      return {
        ok: true,
        json: async () => ({
          success: true,
          invited: body.emails.map((entry) => entry.email),
          failed: [],
        }),
      };
    });
    const list = Array.from({ length: 120 }, (_, i) => `u${i}@x.org`).join('\n');
    render(<InviteMentor tenantSlug="demo" />);
    fireEvent.click(screen.getByRole('button', { name: 'Bulk import' }));
    fireEvent.change(screen.getByLabelText('Email list'), { target: { value: list } });
    fireEvent.click(screen.getByRole('button', { name: /Import 120 users/i }));

    expect(await screen.findByText('Successfully invited 120 users')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const chunkSizes = fetchMock.mock.calls.map(
      ([, init]) => (JSON.parse(String((init as RequestInit).body)) as { emails: unknown[] }).emails.length,
    );
    expect(chunkSizes).toEqual([50, 50, 20]);
  });
});
