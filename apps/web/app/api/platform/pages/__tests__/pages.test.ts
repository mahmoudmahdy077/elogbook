import { describe, it, expect, vi, beforeEach } from 'vitest';

// T24 + S5-L13: platform editorial API. Tenant operators are denied; drafts
// validate; mutations run through audited SECURITY DEFINER RPCs; publish is
// pointer-moving with optimistic concurrency.

const { serverRpc } = vi.hoisted(() => ({ serverRpc: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => ({ rpc: serverRpc })),
}));
vi.mock('@/lib/supabase/require-platform-admin', () => ({ requirePlatformAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createServiceRoleClient: vi.fn() }));

import { requirePlatformAdmin } from '@/lib/supabase/require-platform-admin';
import { createServiceRoleClient } from '@/lib/supabase/admin';
import { GET as listGet, POST as createPost } from '../route';
import { PUT as saveDraft } from '../[id]/route';
import { POST as publishPost } from '../[id]/publish/route';

type Guard = Awaited<ReturnType<typeof requirePlatformAdmin>>;
const OPERATOR = {
  ok: true as const,
  user: { id: 'u1' },
  operator: { user_id: 'u1' },
  profile: { id: 'p1', tenant_id: 't1' },
} as unknown as Guard;
const DENIED = { ok: false as const, error: 'Platform access required', status: 403 as const } as unknown as Guard;

function req(body?: unknown) {
  return new Request('http://localhost/x', {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as unknown as Parameters<typeof createPost>[0];
}
const pageCtx = (id: string) => ({ params: Promise.resolve({ id }) });

interface Fixture {
  pages?: Record<string, unknown>[];
  pageSingle?: Record<string, unknown> | null;
  revisions?: Record<string, unknown>[];
  revisionSingle?: Record<string, unknown> | null;
  rpcError?: { message: string; code?: string } | null;
  rpcResult?: unknown;
}

function mockAdmin(fx: Fixture = {}) {
  serverRpc.mockReset();
  serverRpc.mockImplementation(async (fn: string) => {
    if (fx.rpcError) return { data: null, error: fx.rpcError };
    if (fn === 'platform_create_web_page') {
      return { data: fx.rpcResult ?? { page: { id: 'page-new', slug: 'about', locale: 'en' }, revision: { id: 'rev-new' } }, error: null };
    }
    if (fn === 'platform_save_web_page_draft') {
      return { data: fx.rpcResult ?? { revision: { id: 'rev-new' } }, error: null };
    }
    if (fn === 'platform_publish_web_page') {
      return { data: fx.rpcResult ?? { published_revision_id: 'rev-new' }, error: null };
    }
    return { data: null, error: { message: `unexpected rpc ${fn}` } };
  });
  const selectChain = (rows: unknown) => {
    const chain: Record<string, (...a: never[]) => unknown> = {};
    chain.eq = () => chain;
    chain.order = () => chain;
    chain.limit = () => Promise.resolve({ data: rows, error: null });
    chain.single = () => Promise.resolve({ data: Array.isArray(rows) ? (rows[0] ?? null) : rows, error: null });
    return chain;
  };
  vi.mocked(createServiceRoleClient).mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'site_pages') {
        return {
          select: vi.fn(() => selectChain(fx.pages ?? (fx.pageSingle ? [fx.pageSingle] : []))),
        };
      }
      if (table === 'site_page_revisions') {
        return {
          select: vi.fn(() => selectChain(fx.revisions ?? (fx.revisionSingle ? [fx.revisionSingle] : []))),
        };
      }
      return {};
    }),
  } as never);
}

describe('platform pages API (T24 + S5-L13 audited RPCs)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('denies non-operators on every endpoint', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(DENIED);
    mockAdmin();
    expect((await listGet()).status).toBe(403);
    expect((await createPost(req({ slug: 'x' }))).status).toBe(403);
    expect((await saveDraft(req({ content: { blocks: [] } }), pageCtx('p'))).status).toBe(403);
    expect((await publishPost(req({ revision_id: 'r' }), pageCtx('p'))).status).toBe(403);
  });

  it('rejects bad slugs and invalid content on create without calling the RPC', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin();
    expect((await createPost(req({ slug: 'Bad Slug!' }))).status).toBe(400);
    expect(
      (await createPost(req({ slug: 'ok', content: { blocks: [{ type: 'nope' }] } }))).status,
    ).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });

  it('creates pages with an initial draft through the audited RPC', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin();
    const res = await createPost(
      req({ slug: 'about', locale: 'en-US', content: { blocks: [{ type: 'text', body: 'hi' }] } }),
    );
    expect(res.status).toBe(201);
    expect(serverRpc).toHaveBeenCalledWith('platform_create_web_page', {
      p_slug: 'about',
      p_locale: 'en-US',
      p_content: { blocks: [{ type: 'text', body: 'hi' }] },
    });
    const body = await res.json();
    expect(body.page.id).toBe('page-new');
    expect(body.revision.id).toBe('rev-new');
  });

  it('maps duplicate page conflicts to 409', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({ rpcError: { message: 'duplicate key value violates unique constraint', code: '23505' } });
    const res = await createPost(req({ slug: 'about' }));
    expect(res.status).toBe(409);
  });

  it('saves validated drafts through the audited RPC only', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin();
    const bad = await saveDraft(req({ content: { blocks: [{ type: 'text', body: '<b>x</b>' }] } }), pageCtx('p1'));
    expect(bad.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
    const good = await saveDraft(req({ content: { blocks: [{ type: 'text', body: 'hello' }] } }), pageCtx('p1'));
    expect(good.status).toBe(201);
    expect(serverRpc).toHaveBeenCalledWith('platform_save_web_page_draft', {
      p_page_id: 'p1',
      p_content: { blocks: [{ type: 'text', body: 'hello' }] },
    });
  });

  it('publishes through the atomic audited RPC; stale editors get 409', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({
      pageSingle: { id: 'p1', published_revision_id: 'rev-old' },
      revisionSingle: { id: 'rev-new', content: { blocks: [{ type: 'text', body: 'v2' }] }, status: 'draft' },
    });
    const okRes = await publishPost(
      req({ revision_id: 'rev-new', expected_current_revision_id: 'rev-old' }),
      pageCtx('p1'),
    );
    expect(okRes.status).toBe(200);
    expect(serverRpc).toHaveBeenCalledWith('platform_publish_web_page', {
      p_page_id: 'p1',
      p_revision_id: 'rev-new',
      p_expected_pointer: 'rev-old',
      p_expectation_set: true,
    });

    const stale = await publishPost(
      req({ revision_id: 'rev-new', expected_current_revision_id: 'rev-ancient' }),
      pageCtx('p1'),
    );
    expect(stale.status).toBe(409);
  });

  it('maps an RPC pointer conflict to 409', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({
      pageSingle: { id: 'p1', published_revision_id: 'rev-old' },
      revisionSingle: { id: 'rev-new', content: { blocks: [{ type: 'text', body: 'v2' }] }, status: 'draft' },
      rpcError: { message: 'pointer_conflict', code: 'P0003' },
    });
    const res = await publishPost(
      req({ revision_id: 'rev-new', expected_current_revision_id: 'rev-old' }),
      pageCtx('p1'),
    );
    expect(res.status).toBe(409);
  });

  it('refuses to publish revisions that no longer validate', async () => {
    vi.mocked(requirePlatformAdmin).mockResolvedValue(OPERATOR);
    mockAdmin({
      pageSingle: { id: 'p1', published_revision_id: null },
      revisionSingle: { id: 'rev-x', content: { blocks: [{ type: 'carousel' }] }, status: 'draft' },
    });
    const res = await publishPost(req({ revision_id: 'rev-x' }), pageCtx('p1'));
    expect(res.status).toBe(400);
    expect(serverRpc).not.toHaveBeenCalled();
  });
});
