import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));

import ThemeRevisionHistory from '../ThemeRevisionHistory';
import type { ThemeRevision } from '@/lib/tenant/theme-revisions';

const revisions: ThemeRevision[] = [
  {
    id: 'rev-2',
    version: 2,
    createdAt: '2026-12-18T09:05:00Z',
    config: { primary_color: '#007AFF' },
  },
  {
    id: 'rev-1',
    version: 1,
    createdAt: '2026-12-17T08:00:00Z',
    config: { primary_color: '#111111', institution_name: 'Old Name' },
  },
];

describe('ThemeRevisionHistory', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('marks the current version and reverts an older one through the branding API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, version: 3 }),
    });
    render(
      <ThemeRevisionHistory
        tenantSlug="demo"
        revisions={revisions}
        currentBranding={{ primary_color: '#007AFF' }}
        canRevert
      />,
    );

    const rows = screen.getAllByTestId('theme-revision-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Current');
    expect(rows[0].textContent).toContain('color #007AFF');

    fireEvent.click(screen.getByText('Revert to v1'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/branding',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(sent).toEqual({ revert_revision_id: 'rev-1' });
    expect(await screen.findByText(/Reverted to version 1/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows the server error when revert is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Branding is not available on your plan' }),
    });
    render(
      <ThemeRevisionHistory
        tenantSlug="demo"
        revisions={revisions}
        currentBranding={{ primary_color: '#007AFF' }}
        canRevert
      />,
    );
    fireEvent.click(screen.getByText('Revert to v1'));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Branding is not available on your plan',
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it('hides revert actions when the plan lacks custom branding', () => {
    render(
      <ThemeRevisionHistory
        tenantSlug="demo"
        revisions={revisions}
        currentBranding={{ primary_color: '#007AFF' }}
        canRevert={false}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/History is read-only/)).toBeTruthy();
  });

  it('shows an honest empty state when no versions are archived yet', () => {
    render(
      <ThemeRevisionHistory
        tenantSlug="demo"
        revisions={[]}
        currentBranding={{}}
        canRevert
      />,
    );
    expect(screen.getByText(/No saved versions yet/)).toBeTruthy();
  });
});
