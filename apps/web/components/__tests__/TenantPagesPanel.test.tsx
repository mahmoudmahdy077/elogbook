import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh }),
}));

import TenantPagesPanel from '../TenantPagesPanel';

const PAGE = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'about-us',
  locale: 'en',
  published_revision_id: null,
};

describe('TenantPagesPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists tenant pages with their publish state and editor link', () => {
    render(<TenantPagesPanel tenantSlug="demo" initialPages={[PAGE]} />);
    expect(screen.getByText('about-us')).toBeTruthy();
    expect(screen.getByText(/Draft only/)).toBeTruthy();
    const link = screen.getByText('Open editor').closest('a');
    expect(link?.getAttribute('href')).toBe(`/demo/admin/pages/${PAGE.id}`);
  });

  it('links published pages to their public tenant URL only', () => {
    render(
      <TenantPagesPanel
        tenantSlug="demo"
        initialPages={[PAGE, { ...PAGE, id: 'page-live', slug: 'handbook', published_revision_id: 'rev-1' }]}
      />,
    );
    const links = screen.getAllByText('Open public page');
    expect(links).toHaveLength(1);
    expect(links[0].closest('a')?.getAttribute('href')).toBe('/p/demo/handbook');
  });

  it('shows an empty state when the tenant has no pages', () => {
    render(<TenantPagesPanel tenantSlug="demo" initialPages={[]} />);
    expect(screen.getByText('No public pages yet.')).toBeTruthy();
  });

  it('validates the slug locally before calling the API', () => {
    render(<TenantPagesPanel tenantSlug="demo" initialPages={[]} />);
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'Bad Slug' } });
    fireEvent.click(screen.getByText('Create draft page'));
    expect(
      screen.getByText('Slug must be lowercase letters and numbers with single dashes.'),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('creates a draft page and opens its editor', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ page: { id: 'page-2', slug: 'contact', locale: 'en' }, revision: { id: 'rev-1' } }),
    });
    render(<TenantPagesPanel tenantSlug="demo" initialPages={[]} />);
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'contact' } });
    fireEvent.click(screen.getByText('Create draft page'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/demo/admin/pages',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      slug: 'contact',
      locale: 'en',
      content: { blocks: [] },
    });
    expect(await screen.findByText(/Draft page created/)).toBeTruthy();
    expect(push).toHaveBeenCalledWith('/demo/admin/pages/page-2');
  });

  it('shows the server error when creation is rejected', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'duplicate key value violates unique constraint' }),
    });
    render(<TenantPagesPanel tenantSlug="demo" initialPages={[]} />);
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'contact' } });
    fireEvent.click(screen.getByText('Create draft page'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'duplicate key value violates unique constraint',
    );
    expect(push).not.toHaveBeenCalled();
  });
});
