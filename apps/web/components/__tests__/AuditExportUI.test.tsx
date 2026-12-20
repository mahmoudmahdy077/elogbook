import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AuditExportUI from '../AuditExportUI';

describe('AuditExportUI', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
    if (!URL.createObjectURL) URL.createObjectURL = vi.fn(() => 'blob:audit');
    if (!URL.revokeObjectURL) URL.revokeObjectURL = vi.fn();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audit');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('carries the active audit trail filters into the CSV export request', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      headers: {
        get: (name: string) =>
          name === 'Content-Type' ? 'text/csv' : 'attachment; filename="audit.csv"',
      },
      blob: async () => new Blob(['id,created_at\n']),
    });

    render(
      <AuditExportUI
        tenantSlug="demo"
        dateFrom="2026-12-19"
        dateTo="2026-12-20"
        actionType="audit_export"
        resourceType="audit"
        userId="11111111-1111-4111-8111-111111111111"
        view="suspicious"
      />,
    );

    fireEvent.click(screen.getByText('Export CSV'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/api/demo/audit/export?');
    expect(url).toContain('startDate=2026-12-19');
    expect(url).toContain('endDate=2026-12-20');
    expect(url).toContain('action_type=audit_export');
    expect(url).toContain('resource_type=audit');
    expect(url).toContain('user_id=11111111-1111-4111-8111-111111111111');
    expect(url).toContain('view=suspicious');
    expect(screen.getByText(/action audit_export/)).toBeTruthy();
  });

  it('does not send filter params that are empty', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      headers: {
        get: (name: string) =>
          name === 'Content-Type' ? 'text/csv' : 'attachment; filename="audit.csv"',
      },
      blob: async () => new Blob(['id,created_at\n']),
    });

    render(<AuditExportUI tenantSlug="demo" dateFrom="" dateTo="" />);
    fireEvent.click(screen.getByText('Export CSV'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).not.toContain('action_type=');
    expect(url).not.toContain('resource_type=');
    expect(url).not.toContain('user_id=');
    expect(url).not.toContain('view=');
  });
});
