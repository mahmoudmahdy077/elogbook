import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PlatformOperatorsPanel from '../PlatformOperatorsPanel';

const OPERATOR = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Mona Operator',
  role: 'admin',
  status: 'active' as const,
  reason: 'founding operator',
  granted_by: null,
  created_at: '2026-12-16T10:00:00.000Z',
  updated_at: '2026-12-16T10:00:00.000Z',
};

describe('PlatformOperatorsPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('grants platform access through the operators API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, operator: { ...OPERATOR, display_name: undefined } }),
    });
    render(<PlatformOperatorsPanel initialOperators={[]} />);

    fireEvent.change(screen.getByLabelText('User ID (UUID)'), {
      target: { value: OPERATOR.user_id },
    });
    fireEvent.change(screen.getByLabelText('Reason (optional)'), {
      target: { value: ' cover shift ' },
    });
    fireEvent.click(screen.getByText('Grant access'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/operators',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload).toEqual({ user_id: OPERATOR.user_id, reason: 'cover shift' });
    expect(await screen.findByText(/Platform access granted/)).toBeTruthy();
  });

  it('looks up a user by email, fills the user ID and grants access', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user: {
            user_id: OPERATOR.user_id,
            email: 'target@example.com',
            has_profile: true,
            full_name: 'Target User',
            role: 'resident',
            status: 'active',
            tenant_name: 'Demo Hospital',
            tenant_slug: 'demo',
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, operator: { ...OPERATOR } }),
      });
    render(<PlatformOperatorsPanel initialOperators={[]} />);

    fireEvent.change(screen.getByLabelText('Find user by email'), {
      target: { value: ' Target@Example.com ' },
    });
    fireEvent.click(screen.getByText('Look up'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/operators/lookup?email=Target%40Example.com',
      );
    });
    expect(await screen.findByText(/Found Target User \(resident\) at Demo Hospital/)).toBeTruthy();
    const userIdInput = screen.getByLabelText('User ID (UUID)') as HTMLInputElement;
    expect(userIdInput.value).toBe(OPERATOR.user_id);

    fireEvent.click(screen.getByText('Grant access'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/operators',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      user_id: OPERATOR.user_id,
    });
    expect(await screen.findByText(/Platform access granted/)).toBeTruthy();
  });

  it('shows an honest not-found message when no account matches the email', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'No user found with that email' }),
    });
    render(<PlatformOperatorsPanel initialOperators={[]} />);

    fireEvent.change(screen.getByLabelText('Find user by email'), {
      target: { value: 'nobody@example.com' },
    });
    fireEvent.click(screen.getByText('Look up'));

    expect(await screen.findByText('No user found with that email')).toBeTruthy();
    expect((screen.getByLabelText('User ID (UUID)') as HTMLInputElement).value).toBe('');
  });

  it('refuses to grant a found auth account that has no elogbook profile', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        user: {
          user_id: OPERATOR.user_id,
          email: 'noprofile@example.com',
          has_profile: false,
          full_name: null,
          role: null,
          status: null,
          tenant_name: null,
          tenant_slug: null,
        },
      }),
    });
    render(<PlatformOperatorsPanel initialOperators={[]} />);

    fireEvent.change(screen.getByLabelText('Find user by email'), {
      target: { value: 'noprofile@example.com' },
    });
    fireEvent.click(screen.getByText('Look up'));

    expect(await screen.findByText(/no elogbook profile/)).toBeTruthy();
    expect((screen.getByLabelText('User ID (UUID)') as HTMLInputElement).value).toBe('');
    expect((screen.getByText('Grant access') as HTMLButtonElement).disabled).toBe(true);
  });

  it('suspends an active operator via PATCH', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, operator: { ...OPERATOR, status: 'suspended' } }),
    });
    render(<PlatformOperatorsPanel initialOperators={[OPERATOR]} />);

    fireEvent.click(screen.getByText('Suspend'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/platform/operators/${OPERATOR.user_id}`,
        expect.objectContaining({ method: 'PATCH' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ status: 'suspended' });
    expect(await screen.findByText(/Operator is now suspended/)).toBeTruthy();
    expect(screen.getByText('Reactivate')).toBeTruthy();
  });

  it('shows the server guard message when the last operator cannot be removed', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'cannot remove the last active platform administrator' }),
    });
    render(<PlatformOperatorsPanel initialOperators={[OPERATOR]} />);

    fireEvent.click(screen.getByText('Revoke'));

    expect(
      await screen.findByText('cannot remove the last active platform administrator'),
    ).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
  });
});
