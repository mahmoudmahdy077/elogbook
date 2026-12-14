import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mock next/server
// ---------------------------------------------------------------------------
vi.mock('next/server', () => {
  class MockNextResponse {
    readonly status: number;
    private readonly _body: unknown;
    readonly headers: Headers;
    constructor(body: unknown, init?: ResponseInit) {
      this.status = init?.status ?? 200;
      this._body = body;
      this.headers = new Headers(init?.headers);
    }
    async json() { return this._body; }
    static json(body: unknown, init?: ResponseInit) {
      return new MockNextResponse(body, init);
    }
  }
  return { NextResponse: MockNextResponse };
});

// ---------------------------------------------------------------------------
// Mock rate limiter
// ---------------------------------------------------------------------------
vi.mock('@/lib/rate-limit-redis', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
  rateLimitResponse: vi.fn((retryAfter: number) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (NextResponse as any).json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(retryAfter) } })),
}));

import { NextResponse } from 'next/server';

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------
const USER_ID = 'user-1-uuid';
const PROFILE_ID = 'profile-1-uuid';
const TENANT_ID = 'tenant-1-uuid';
const CASE_ID = 'case-1-uuid';

type Row = Record<string, unknown>;

let profilesRow: Row | null = {
  id: PROFILE_ID,
  tenant_id: TENANT_ID,
  role: 'resident',
  tenants: { slug: 'tenant-a' },
};

let phiResult: Row | null = {
  id: CASE_ID,
  tenant_id: TENANT_ID,
  resident_id: PROFILE_ID,
  is_deidentified: false,
  patient_mrn: 'MRN-998877',
  patient_dob: '1990-01-02',
  revealed: true,
};
let rpcError: { message: string } | null = null;
let rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
let unauthenticated = false;

// ---------------------------------------------------------------------------
// Mock server supabase (RLS-bound client)
// ---------------------------------------------------------------------------
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: vi.fn(async () => mockServerSupabase()),
}));

function mockServerSupabase() {
  return {
    auth: {
    mfa: { getAuthenticatorAssuranceLevel: vi.fn().mockResolvedValue({ data: { currentLevel: 'aal2' }, error: null }) },
    getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    signOut: vi.fn(),
      getUser: vi.fn(async () =>
        unauthenticated
          ? { data: { user: null }, error: new Error('no session') }
          : { data: { user: { id: USER_ID } }, error: null }
      ),
    },
    from: vi.fn((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => ({ data: profilesRow, error: profilesRow ? null : new Error('no profile') })),
            })),
          })),
        };
      }
      throw new Error(`unexpected direct table read: ${table}`);
    }),
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      if (rpcError) return { data: null, error: rpcError };
      return { data: phiResult, error: null };
    }),
  };
}

import { POST } from '../route';

function call(tenant: string, id: string) {
  return POST(new Request('http://localhost/x', { method: 'POST' }), {
    params: Promise.resolve({ tenant, id }),
  });
}

describe('POST /api/[tenant]/cases/[id]/phi-reveal', () => {
  beforeEach(() => {
    profilesRow = {
      id: PROFILE_ID,
      tenant_id: TENANT_ID,
      role: 'resident',
      tenants: { slug: 'tenant-a' },
    };
    phiResult = {
      id: CASE_ID,
      tenant_id: TENANT_ID,
      resident_id: PROFILE_ID,
      is_deidentified: false,
      patient_mrn: 'MRN-998877',
      patient_dob: '1990-01-02',
      revealed: true,
    };
    rpcError = null;
    rpcCalls = [];
    unauthenticated = false;
  });

  it('reveals PHI through the audited SECURITY DEFINER RPC without selecting raw columns directly', async () => {
    const res = await call('tenant-a', CASE_ID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ mrn: 'MRN-998877', dob: '1990-01-02', revealed: true });
    expect(rpcCalls).toEqual([{ name: 'reveal_case_phi', args: { p_case_id: CASE_ID } }]);
  });

  it('returns 404 when the RPC reports no visible case', async () => {
    phiResult = null;
    const res = await call('tenant-a', 'missing-uuid');
    expect(res.status).toBe(404);
    expect(rpcCalls).toHaveLength(1);
  });

  it('returns 404 when a resident probes another resident\u2019s case (RPC applies ownership)', async () => {
    phiResult = null;
    const res = await call('tenant-a', 'case-2-uuid');
    expect(res.status).toBe(404);
    expect(rpcCalls).toHaveLength(1);
  });

  it('returns 403 on tenant slug mismatch before calling the RPC', async () => {
    const res = await call('tenant-b', CASE_ID);
    expect(res.status).toBe(403);
    expect(rpcCalls).toHaveLength(0);
  });

  it('returns nulls without audit for de-identified cases', async () => {
    phiResult = {
      id: CASE_ID,
      tenant_id: TENANT_ID,
      resident_id: PROFILE_ID,
      is_deidentified: true,
      patient_mrn: null,
      patient_dob: null,
      revealed: false,
    };
    const res = await call('tenant-a', CASE_ID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mrn: null, dob: null, revealed: false });
  });

  it('returns 500 without leaking PHI when the audited RPC fails', async () => {
    rpcError = { message: 'audit insert failed' };
    const res = await call('tenant-a', CASE_ID);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.mrn).toBeUndefined();
    expect(body.dob).toBeUndefined();
  });

  it('returns 401 when not authenticated', async () => {
    unauthenticated = true;
    const res = await call('tenant-a', CASE_ID);
    expect(res.status).toBe(401);
    expect(rpcCalls).toHaveLength(0);
  });
});
