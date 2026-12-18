import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TenantReleaseNoticesPanel from '../TenantReleaseNoticesPanel';

const NOTICES = {
  release: {
    version: '1.4.0',
    commitShort: 'e31b76b',
    builtAt: '2026-12-18T16:26:00.000Z',
  },
  announcementsAvailable: true,
  announcements: [
    { id: 'n1', title: 'Scheduled maintenance', body: 'Sunday 02:00 UTC', severity: 'warning' as const },
    { id: 'n2', title: 'New module', body: 'Duty hours are now available', severity: 'info' as const },
  ],
};

describe('TenantReleaseNoticesPanel', () => {
  it('renders the release summary and active notices', () => {
    render(<TenantReleaseNoticesPanel notices={NOTICES} />);
    expect(screen.getByRole('heading', { name: 'Platform updates' })).toBeTruthy();
    expect(screen.getByTestId('tenant-release-summary').textContent).toBe(
      'Version 1.4.0 · Build e31b76b · Built 2026-12-18 16:26 UTC',
    );
    expect(screen.getByText('Scheduled maintenance')).toBeTruthy();
    expect(screen.getByText('Sunday 02:00 UTC')).toBeTruthy();
    expect(screen.getByText('New module')).toBeTruthy();
    expect(screen.getAllByRole('status').length).toBe(2);
  });

  it('shows an honest empty state and unavailable state', () => {
    const { rerender } = render(
      <TenantReleaseNoticesPanel notices={{ ...NOTICES, announcements: [] }} />,
    );
    expect(screen.getByText('No active platform notices right now.')).toBeTruthy();

    rerender(<TenantReleaseNoticesPanel notices={{ ...NOTICES, announcements: [], announcementsAvailable: false }} />);
    expect(screen.getByText('Platform notices could not be loaded right now.')).toBeTruthy();
  });

  it('renders critical notices as alerts', () => {
    render(
      <TenantReleaseNoticesPanel
        notices={{
          ...NOTICES,
          announcements: [{ id: 'c1', title: 'Urgent', body: 'Act now', severity: 'critical' }],
        }}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('Urgent');
  });
});
