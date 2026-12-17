import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

import PlatformPagesPanel from '../PlatformPagesPanel';

const PAGE = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'about',
  locale: 'en',
  published_revision_id: null,
};

describe('PlatformPagesPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists platform pages with editor links and public links only when published', () => {
    render(
      <PlatformPagesPanel
        initialPages={[PAGE, { ...PAGE, id: 'page-live', slug: 'handbook', published_revision_id: 'rev-1' }]}
      />,
    );
    expect(screen.getByText('about')).toBeTruthy();
    const editorLinks = screen.getAllByText('Open editor');
    expect(editorLinks).toHaveLength(2);
    expect(editorLinks[0].closest('a')?.getAttribute('href')).toBe(`/platform/pages/${PAGE.id}`);
    const publicLinks = screen.getAllByText('Open public page');
    expect(publicLinks).toHaveLength(1);
    expect(publicLinks[0].closest('a')?.getAttribute('href')).toBe('/pub/handbook');
  });

  it('shows an empty state when there are no platform pages', () => {
    render(<PlatformPagesPanel initialPages={[]} />);
    expect(screen.getByText('No platform pages yet.')).toBeTruthy();
  });

  it('validates the slug locally before calling the API', () => {
    render(<PlatformPagesPanel initialPages={[]} />);
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'Bad Slug' } });
    fireEvent.click(screen.getByText('Create draft page'));
    expect(
      screen.getByText('Slug must be lowercase letters and numbers with single dashes.'),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('creates a draft page through the platform API and opens its editor', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ page: { id: 'page-2', slug: 'about', locale: 'en' }, revision: { id: 'rev-1' } }),
    });
    render(<PlatformPagesPanel initialPages={[]} />);
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'about' } });
    fireEvent.click(screen.getByText('Create draft page'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/platform/pages',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      slug: 'about',
      locale: 'en',
      content: { blocks: [] },
    });
    expect(await screen.findByText(/Draft page created/)).toBeTruthy();
    expect(push).toHaveBeenCalledWith('/platform/pages/page-2');
  });

  it('shows the server error when creation is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'duplicate key value violates unique constraint' }),
    });
    render(<PlatformPagesPanel initialPages={[]} />);
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'about' } });
    fireEvent.click(screen.getByText('Create draft page'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'duplicate key value violates unique constraint',
    );
    expect(push).not.toHaveBeenCalled();
  });
});
