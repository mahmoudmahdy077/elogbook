import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PlatformUsersPanel from '../PlatformUsersPanel';

const USER = {
  id: 'profile-1',
  fullName: 'Mona Hassan',
  role: 'institution_admin',
  status: 'active',
  tenantId: 'tenant-1',
  tenantName: 'Cairo University Hospital',
  tenantSlug: 'cairo-university',
  createdAt: '2026-12-17T10:00:00.000Z',
};

describe('PlatformUsersPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders users with role, tenant, and status', () => {
    render(<PlatformUsersPanel initialUsers={[USER]} />);
    expect(screen.getByText('Mona Hassan')).toBeTruthy();
    expect(screen.getByText(/institution admin · active · Cairo University Hospital/)).toBeTruthy();
  });

  it('filters users with the search box', () => {
    render(
      <PlatformUsersPanel
        initialUsers={[
          USER,
          { ...USER, id: 'profile-2', fullName: 'Omar Ali', role: 'resident', status: 'deactivated' },
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText('Search users'), { target: { value: 'omar' } });
    expect(screen.getByText('Omar Ali')).toBeTruthy();
    expect(screen.queryByText('Mona Hassan')).toBeNull();
  });

  it('requires a reason before confirming an MFA reset', () => {
    render(<PlatformUsersPanel initialUsers={[USER]} />);
    fireEvent.click(screen.getByText('Reset MFA'));
    const confirm = screen.getByText('Confirm reset MFA') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Lost phone' } });
    expect(confirm.disabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the audited MFA reset and shows the outcome', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, factors_removed: 2, reenroll: true }),
    });
    render(<PlatformUsersPanel initialUsers={[USER]} />);
    fireEvent.click(screen.getByText('Reset MFA'));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Lost authenticator' } });
    fireEvent.click(screen.getByText('Confirm reset MFA'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/users/profile-1/mfa-reset',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      reason: 'Lost authenticator',
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'MFA reset for Mona Hassan. 2 factor(s) removed',
    );
  });

  it('shows the server error when the reset is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'A reason is required for the audit log' }),
    });
    render(<PlatformUsersPanel initialUsers={[USER]} />);
    fireEvent.click(screen.getByText('Reset MFA'));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Lost phone' } });
    fireEvent.click(screen.getByText('Confirm reset MFA'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A reason is required for the audit log',
    );
  });

  it('refreshes the directory from the read-only API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ users: [USER] }),
    });
    render(<PlatformUsersPanel initialUsers={[]} />);
    expect(screen.getByText('No users found.')).toBeTruthy();
    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/platform/users?limit=100');
    });
    expect(await screen.findByText('Mona Hassan')).toBeTruthy();
  });
});
