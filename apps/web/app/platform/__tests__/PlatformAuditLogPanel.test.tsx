import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PlatformAuditLogPanel from '../PlatformAuditLogPanel';

const ENTRY = {
  id: '22222222-2222-4222-8222-222222222222',
  actorId: '11111111-1111-4111-8111-111111111111',
  action: 'web_maintenance_update',
  resourceType: 'platform_web_maintenance',
  resourceId: 'true',
  beforeState: { mode: 'off' },
  afterState: { mode: 'full' },
  metadata: null,
  createdAt: '2026-12-17T10:00:00.000Z',
};

describe('PlatformAuditLogPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders entries with friendly labels, resource and short actor', () => {
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    expect(screen.getByText('Web maintenance updated')).toBeTruthy();
    expect(screen.getByText(/platform_web_maintenance/)).toBeTruthy();
    expect(screen.getByText('11111111')).toBeTruthy();
    expect(screen.getByText('Details')).toBeTruthy();
  });

  it('shows an empty state when there are no audit entries', () => {
    render(<PlatformAuditLogPanel initialEntries={[]} />);
    expect(screen.getByText('No platform audit entries yet.')).toBeTruthy();
  });

  it('refreshes the audit trail from the read-only API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY] }),
    });
    render(<PlatformAuditLogPanel initialEntries={[]} />);
    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/platform/audit-logs?limit=25');
    });
    expect(await screen.findByText('Web maintenance updated')).toBeTruthy();
  });

  it('shows an error when refresh fails', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Platform access required' }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    fireEvent.click(screen.getByText('Refresh'));
    expect(await screen.findByText('Platform access required')).toBeTruthy();
  });
});
