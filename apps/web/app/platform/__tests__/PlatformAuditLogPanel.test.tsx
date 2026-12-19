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
    expect(screen.getByText('Web maintenance updated', { selector: 'p' })).toBeTruthy();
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
    expect(await screen.findByText('Web maintenance updated', { selector: 'p' })).toBeTruthy();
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

  it('filters by action through the API and resets to page 1', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} initialHasNext />);
    fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
      target: { value: 'tenant_status_change' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/audit-logs?limit=25&action=tenant_status_change',
      );
    });
  });

  it('moves to the next and previous page', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} initialHasNext />);
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/platform/audit-logs?limit=25&page=2');
    });
    expect((screen.getByText('Previous page') as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByText('Next page') as HTMLButtonElement).disabled).toBe(true);

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    fireEvent.click(screen.getByText('Previous page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith('/api/platform/audit-logs?limit=25');
    });
  });

  it('offers action options from loaded entries and disables previous on page 1', () => {
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    expect(screen.getByText('Web maintenance updated', { selector: 'option' })).toBeTruthy();
    expect((screen.getByText('Previous page') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Next page') as HTMLButtonElement).disabled).toBe(true);
  });
});
