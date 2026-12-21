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
    expect(screen.getByText(/platform_web_maintenance/, { selector: 'p' })).toBeTruthy();
    expect(screen.getByText('11111111', { selector: 'span' })).toBeTruthy();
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

  it('applies from/to date filters through the API and resets to page 1', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} initialHasNext />);
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-17' },
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail to date'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.click(screen.getByText('Apply dates'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/audit-logs?limit=25&from=2026-12-17&to=2026-12-18',
      );
    });
  });

  it('keeps the active date range when changing action or page', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} initialHasNext />);
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-17' },
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail to date'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.click(screen.getByText('Apply dates'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/audit-logs?limit=25&from=2026-12-17&to=2026-12-18',
      );
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&from=2026-12-17&to=2026-12-18&page=2',
      );
    });
  });

  it('shows the API error when the date range is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'startDate must be on or before endDate.' }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-19' },
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail to date'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.click(screen.getByText('Apply dates'));
    expect(await screen.findByText('startDate must be on or before endDate.')).toBeTruthy();
  });

  it('builds an export link from the applied action and date filters', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    const link = screen.getByText('Export CSV') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/api/platform/audit-logs/export');

    fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
      target: { value: 'tenant_status_change' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-17' },
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail to date'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.click(screen.getByText('Apply dates'));

    await waitFor(() => {
      expect(link.getAttribute('href')).toBe(
        '/api/platform/audit-logs/export?action=tenant_status_change&from=2026-12-17&to=2026-12-18',
      );
    });
  });

  it('offers action options from loaded entries and disables previous on page 1', () => {
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    expect(screen.getByText('Web maintenance updated', { selector: 'option' })).toBeTruthy();
    expect((screen.getByText('Previous page') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Next page') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows resolved actor names instead of short ids when provided', () => {
    render(
      <PlatformAuditLogPanel
        initialEntries={[ENTRY]}
        actorNames={{ [ENTRY.actorId]: 'Dr. Ada Lovelace' }}
      />,
    );
    expect(screen.getByText('Dr. Ada Lovelace', { selector: 'span' })).toBeTruthy();
    expect(screen.queryByText('11111111', { selector: 'span' })).toBeNull();
  });

  it('filters by actor through the API and carries it into the export link and pagination', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    render(
      <PlatformAuditLogPanel
        initialEntries={[ENTRY]}
        actorNames={{ [ENTRY.actorId]: 'Dr. Ada Lovelace' }}
        initialHasNext
      />,
    );
    fireEvent.change(screen.getByLabelText('Filter audit trail by actor'), {
      target: { value: ENTRY.actorId },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/platform/audit-logs?limit=25&actor_user_id=${ENTRY.actorId}`,
      );
    });
    expect(screen.getByText('Export CSV').getAttribute('href')).toBe(
      `/api/platform/audit-logs/export?actor_user_id=${ENTRY.actorId}`,
    );

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        `/api/platform/audit-logs?limit=25&actor_user_id=${ENTRY.actorId}&page=2`,
      );
    });
    expect(screen.getByText('Dr. Ada Lovelace', { selector: 'option' })).toBeTruthy();
  });

  it('filters by table through the API and carries it into the export link and pagination', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} initialHasNext />);
    fireEvent.change(screen.getByLabelText('Filter audit trail by table'), {
      target: { value: 'platform_web_maintenance' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/audit-logs?limit=25&resource_type=platform_web_maintenance',
      );
    });
    expect(screen.getByText('Export CSV').getAttribute('href')).toBe(
      '/api/platform/audit-logs/export?resource_type=platform_web_maintenance',
    );

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&resource_type=platform_web_maintenance&page=2',
      );
    });
  });

  it('hides Clear filters until a filter is active and shows it for any active filter', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    expect(screen.queryByText('Clear filters')).toBeNull();

    fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
      target: { value: 'tenant_status_change' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/audit-logs?limit=25&action=tenant_status_change',
      );
    });
    expect(screen.getByText('Clear filters')).toBeTruthy();
  });

  it('clears action, table, actor and date filters plus drafts in one reload', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: true }),
    });
    render(
      <PlatformAuditLogPanel
        initialEntries={[ENTRY]}
        actorNames={{ [ENTRY.actorId]: 'Dr. Ada Lovelace' }}
        initialHasNext
      />,
    );
    fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
      target: { value: 'tenant_status_change' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&action=tenant_status_change',
      );
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail by table'), {
      target: { value: 'platform_web_maintenance' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance',
      );
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail by actor'), {
      target: { value: ENTRY.actorId },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        `/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}`,
      );
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-17' },
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail to date'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.click(screen.getByText('Apply dates'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        `/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}&from=2026-12-17&to=2026-12-18`,
      );
    });
    expect(screen.getByText('Export CSV').getAttribute('href')).toBe(
      `/api/platform/audit-logs/export?action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}&from=2026-12-17&to=2026-12-18`,
    );

    // Leave uncleared drafts in the date inputs; Clear filters must reset them too.
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-01' },
    });

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    const callsBefore = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByText('Clear filters'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(callsBefore + 1);
    });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/platform/audit-logs?limit=25');

    const actionSelect = screen.getByLabelText('Filter audit trail by action') as HTMLSelectElement;
    const tableSelect = screen.getByLabelText('Filter audit trail by table') as HTMLSelectElement;
    const actorSelect = screen.getByLabelText('Filter audit trail by actor') as HTMLSelectElement;
    const fromInput = screen.getByLabelText('Filter audit trail from date') as HTMLInputElement;
    const toInput = screen.getByLabelText('Filter audit trail to date') as HTMLInputElement;
    expect(actionSelect.value).toBe('');
    expect(tableSelect.value).toBe('');
    expect(actorSelect.value).toBe('');
    expect(fromInput.value).toBe('');
    expect(toInput.value).toBe('');
    expect(screen.getByText('Export CSV').getAttribute('href')).toBe(
      '/api/platform/audit-logs/export',
    );
    expect(screen.queryByText('Clear filters')).toBeNull();
    expect(screen.getByText('Page 1')).toBeTruthy();

    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith('/api/platform/audit-logs?limit=25');
    });
  });

  it('applies the last 7 days preset from UTC days, keeping filters and updating export', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T12:00:00.000Z'));
    try {
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
      });
      render(
        <PlatformAuditLogPanel
          initialEntries={[ENTRY]}
          actorNames={{ [ENTRY.actorId]: 'Dr. Ada Lovelace' }}
          initialHasNext
        />,
      );
      fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
        target: { value: 'tenant_status_change' },
      });
      await waitFor(() => {
        expect(fetchMock).toHaveBeenLastCalledWith(
          '/api/platform/audit-logs?limit=25&action=tenant_status_change',
        );
      });
      fireEvent.change(screen.getByLabelText('Filter audit trail by table'), {
        target: { value: 'platform_web_maintenance' },
      });
      await waitFor(() => {
        expect(fetchMock).toHaveBeenLastCalledWith(
          '/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance',
        );
      });
      fireEvent.change(screen.getByLabelText('Filter audit trail by actor'), {
        target: { value: ENTRY.actorId },
      });
      await waitFor(() => {
        expect(fetchMock).toHaveBeenLastCalledWith(
          `/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}`,
        );
      });

      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ entries: [ENTRY], page: 2, hasNext: true }),
      });
      fireEvent.click(screen.getByText('Next page'));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenLastCalledWith(
          `/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}&page=2`,
        );
      });

      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
      });
      fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenLastCalledWith(
          `/api/platform/audit-logs?limit=25&action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}&from=2026-12-15&to=2026-12-21`,
        );
      });
      const fromInput = screen.getByLabelText('Filter audit trail from date') as HTMLInputElement;
      const toInput = screen.getByLabelText('Filter audit trail to date') as HTMLInputElement;
      expect(fromInput.value).toBe('2026-12-15');
      expect(toInput.value).toBe('2026-12-21');
      expect(screen.getByText('Export CSV').getAttribute('href')).toBe(
        `/api/platform/audit-logs/export?action=tenant_status_change&resource_type=platform_web_maintenance&actor_user_id=${ENTRY.actorId}&from=2026-12-15&to=2026-12-21`,
      );
      expect(screen.getByText('Page 1')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies the last 30 days preset across a month boundary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-01T10:00:00.000Z'));
    try {
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
      });
      render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
      fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenLastCalledWith(
          '/api/platform/audit-logs?limit=25&from=2026-01-31&to=2026-03-01',
        );
      });
      expect((screen.getByLabelText('Filter audit trail from date') as HTMLInputElement).value).toBe(
        '2026-01-31',
      );
      expect((screen.getByLabelText('Filter audit trail to date') as HTMLInputElement).value).toBe(
        '2026-03-01',
      );
      expect(screen.getByText('Export CSV').getAttribute('href')).toBe(
        '/api/platform/audit-logs/export?from=2026-01-31&to=2026-03-01',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('disables date preset buttons while loading', async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
    );
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    fireEvent.click(screen.getByText('Refresh'));
    const last7 = screen.getByRole('button', { name: 'Last 7 days' }) as HTMLButtonElement;
    const last30 = screen.getByRole('button', { name: 'Last 30 days' }) as HTMLButtonElement;
    expect(last7.disabled).toBe(true);
    expect(last30.disabled).toBe(true);
    resolveFetch({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    await waitFor(() => {
      expect(last7.disabled).toBe(false);
      expect(last30.disabled).toBe(false);
    });
  });

  it('clears a single active date filter from page 2 and returns to page 1', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    fireEvent.change(screen.getByLabelText('Filter audit trail from date'), {
      target: { value: '2026-12-17' },
    });
    fireEvent.click(screen.getByText('Apply dates'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&from=2026-12-17',
      );
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&from=2026-12-17&page=2',
      );
    });
    expect(screen.getByText('Clear filters')).toBeTruthy();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Clear filters'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith('/api/platform/audit-logs?limit=25');
    });
    expect(screen.queryByText('Clear dates')).toBeNull();
    expect(screen.getByText('Page 1')).toBeTruthy();
  });

  it('changes the page size through the API, keeps filters and resets to page 1', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} initialHasNext />);
    const sizeSelect = screen.getByLabelText('Audit entries per page') as HTMLSelectElement;
    expect(sizeSelect.value).toBe('25');
    expect(screen.getByText(/25 per page/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
      target: { value: 'tenant_status_change' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&action=tenant_status_change',
      );
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=25&action=tenant_status_change&page=2',
      );
    });

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: true }),
    });
    fireEvent.change(screen.getByLabelText('Audit entries per page'), {
      target: { value: '50' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=50&action=tenant_status_change',
      );
    });
    expect(screen.getByText('Page 1')).toBeTruthy();
    expect(screen.getByText(/50 per page/)).toBeTruthy();

    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 2, hasNext: false }),
    });
    fireEvent.click(screen.getByText('Next page'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=50&action=tenant_status_change&page=2',
      );
    });

    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=50&action=tenant_status_change&page=2',
      );
    });
  });

  it('caps page size options at the API limit and clears filters without changing page size', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ entries: [ENTRY], page: 1, hasNext: false }),
    });
    render(<PlatformAuditLogPanel initialEntries={[ENTRY]} />);
    const options = Array.from(
      (screen.getByLabelText('Audit entries per page') as HTMLSelectElement).options,
    ).map((option) => option.value);
    expect(options).toEqual(['25', '50', '100']);
    fireEvent.change(screen.getByLabelText('Audit entries per page'), {
      target: { value: '100' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith('/api/platform/audit-logs?limit=100');
    });
    fireEvent.change(screen.getByLabelText('Filter audit trail by action'), {
      target: { value: 'tenant_status_change' },
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/platform/audit-logs?limit=100&action=tenant_status_change',
      );
    });
    fireEvent.click(screen.getByText('Clear filters'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith('/api/platform/audit-logs?limit=100');
    });
    expect((screen.getByLabelText('Audit entries per page') as HTMLSelectElement).value).toBe('100');
  });
});
