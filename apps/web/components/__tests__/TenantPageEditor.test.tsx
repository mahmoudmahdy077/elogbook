import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));

import TenantPageEditor from '../TenantPageEditor';

const REVISION = {
  id: '22222222-2222-4222-8222-222222222222',
  status: 'draft',
  created_at: '2026-12-17T10:00:00.000Z',
};

describe('TenantPageEditor', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('links to the public page only once a revision is published', () => {
    const { rerender } = render(
      <TenantPageEditor
        tenantSlug="demo"
        pageId="page-1"
        pageSlug="about-us"
        revisions={[REVISION]}
        publishedId={null}
      />,
    );
    expect(screen.queryByText('Open public page')).toBeNull();
    rerender(
      <TenantPageEditor
        tenantSlug="demo"
        pageId="page-1"
        pageSlug="about-us"
        revisions={[REVISION]}
        publishedId={REVISION.id}
      />,
    );
    const link = screen.getByText('Open public page').closest('a');
    expect(link?.getAttribute('href')).toBe('/p/demo/about-us');
  });

  it('rejects invalid JSON before calling the API', () => {
    render(
      <TenantPageEditor
        tenantSlug="demo"
        pageId="page-1"
        revisions={[]}
        publishedId={null}
      />,
    );
    fireEvent.change(screen.getByLabelText('Draft content as JSON'), {
      target: { value: '{oops}' },
    });
    fireEvent.click(screen.getByText('Save draft'));
    expect(screen.getByRole('alert')).toHaveTextContent('Draft is not valid JSON.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('saves a draft through the tenant-scoped pages API', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ revision: { id: '33333333-3333-4333-8333-333333333333' } }),
    });
    render(
      <TenantPageEditor
        tenantSlug="demo"
        pageId="page-1"
        revisions={[]}
        publishedId={null}
      />,
    );
    fireEvent.change(screen.getByLabelText('Draft content as JSON'), {
      target: { value: '{"blocks":[{"type":"text","body":"Hello"}]}' },
    });
    fireEvent.click(screen.getByText('Save draft'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/pages/page-1',
        expect.objectContaining({ method: 'PUT' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      content: { blocks: [{ type: 'text', body: 'Hello' }] },
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Draft saved (33333333)');
    expect(refresh).toHaveBeenCalled();
  });

  it('publishes with the optimistic concurrency pointer', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, published_revision_id: REVISION.id }),
    });
    render(
      <TenantPageEditor
        tenantSlug="demo"
        pageId="page-1"
        revisions={[REVISION]}
        publishedId={null}
      />,
    );
    fireEvent.click(screen.getByText('Publish'));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/pages/page-1/publish',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      revision_id: REVISION.id,
      expected_current_revision_id: null,
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Published');
  });

  it('shows a conflict message when publish is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Page was published since you loaded it; reload and retry' }),
    });
    render(
      <TenantPageEditor
        tenantSlug="demo"
        pageId="page-1"
        revisions={[REVISION]}
        publishedId={null}
      />,
    );
    fireEvent.click(screen.getByText('Publish'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Page was published since you loaded it; reload and retry',
    );
  });
});
