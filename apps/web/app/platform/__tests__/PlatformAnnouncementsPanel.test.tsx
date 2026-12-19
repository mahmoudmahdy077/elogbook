import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PlatformAnnouncementsPanel, { type PlatformAnnouncementItem } from '../PlatformAnnouncementsPanel';

const TENANTS = [
  { id: '22222222-2222-4222-8222-222222222222', name: 'North Hospital', slug: 'north' },
  { id: '33333333-3333-4333-8333-333333333333', name: 'South Clinic', slug: 'south' },
];

const ITEMS: PlatformAnnouncementItem[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Platform maintenance',
    body: 'All tenants affected',
    severity: 'info',
    active: true,
    startsAt: null,
    expiresAt: null,
    revision: 1,
    tenantId: null,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    title: 'North only notice',
    body: 'Local training day',
    severity: 'warning',
    active: true,
    startsAt: null,
    expiresAt: null,
    revision: 1,
    tenantId: TENANTS[0].id,
  },
];

describe('PlatformAnnouncementsPanel tenant targeting', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the target for each announcement', () => {
    render(<PlatformAnnouncementsPanel initialAnnouncements={ITEMS} tenants={TENANTS} />);
    expect(screen.getByText(/Target: All tenants/)).toBeTruthy();
    expect(screen.getByText(/Target: North Hospital \(north\)/)).toBeTruthy();
  });

  it('publishes an announcement targeted at one tenant', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        announcement: {
          id: '55555555-5555-4555-8555-555555555555',
          title: 'North only',
          body: 'For north',
          severity: 'warning',
          active: true,
          starts_at: null,
          expires_at: null,
          revision: 1,
          tenant_id: TENANTS[1].id,
        },
      }),
    });
    render(<PlatformAnnouncementsPanel initialAnnouncements={[]} tenants={TENANTS} />);

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'North only' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'For north' } });
    fireEvent.change(screen.getByLabelText('Severity'), { target: { value: 'warning' } });
    fireEvent.change(screen.getByLabelText('Target'), { target: { value: TENANTS[1].id } });
    fireEvent.click(screen.getByText('Publish announcement'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/announcements',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.tenant_id).toBe(TENANTS[1].id);
    expect(await screen.findByText(/Target: South Clinic \(south\)/)).toBeTruthy();
  });

  it('keeps the target when editing and toggling an announcement', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(init.body as string);
      return {
        ok: true,
        json: async () => ({
          success: true,
          announcement: {
            ...ITEMS[1],
            title: payload.title,
            active: payload.active,
            starts_at: payload.starts_at,
            expires_at: payload.expires_at,
            tenant_id: payload.tenant_id,
          },
        }),
      };
    });
    render(<PlatformAnnouncementsPanel initialAnnouncements={ITEMS} tenants={TENANTS} />);

    const editButtons = screen.getAllByText('Edit');
    fireEvent.click(editButtons[1]);
    const target = screen.getByLabelText('Target') as HTMLSelectElement;
    expect(target.value).toBe(TENANTS[0].id);

    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const edited = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(edited.tenant_id).toBe(TENANTS[0].id);

    fireEvent.click(screen.getAllByText('Deactivate')[0]);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const toggled = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(toggled.tenant_id).toBe(TENANTS[0].id);
    expect(toggled.active).toBe(false);
  });
});
