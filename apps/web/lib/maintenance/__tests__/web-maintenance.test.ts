import { describe, it, expect } from 'vitest';
import {
  evaluateWebMaintenanceRequest,
  parseWebMaintenanceInput,
  parseWebMaintenanceState,
  renderMaintenanceHtml,
  type WebMaintenanceState,
} from '../web-maintenance';

const NOW = new Date('2026-12-14T12:00:00.000Z');

function state(overrides: Partial<WebMaintenanceState> = {}): WebMaintenanceState {
  return {
    mode: 'off',
    message: null,
    expiresAt: null,
    revision: 0,
    ...overrides,
  };
}

describe('parseWebMaintenanceState', () => {
  it('defaults to off for missing or malformed rows', () => {
    expect(parseWebMaintenanceState(null, NOW).mode).toBe('off');
    expect(parseWebMaintenanceState({ mode: 'nonsense' }, NOW).mode).toBe('off');
    expect(parseWebMaintenanceState({ mode: 'full' }, NOW)).toMatchObject({
      mode: 'full',
      message: null,
      expiresAt: null,
      revision: 0,
    });
  });

  it('parses a full state with revision and message', () => {
    const parsed = parseWebMaintenanceState(
      {
        mode: 'full',
        message: 'Database upgrade in progress.',
        expires_at: '2026-12-14T14:00:00.000Z',
        revision: 4,
      },
      NOW,
    );
    expect(parsed).toEqual({
      mode: 'full',
      message: 'Database upgrade in progress.',
      expiresAt: '2026-12-14T14:00:00.000Z',
      revision: 4,
    });
  });

  it('treats an expired maintenance window as off', () => {
    const parsed = parseWebMaintenanceState(
      {
        mode: 'full',
        message: 'Expired',
        expires_at: '2026-12-14T11:59:59.000Z',
        revision: 2,
      },
      NOW,
    );
    expect(parsed.mode).toBe('off');
    expect(parsed.message).toBeNull();
    expect(parsed.revision).toBe(2);
  });
});

describe('evaluateWebMaintenanceRequest', () => {
  it('allows everything when mode is off', () => {
    expect(
      evaluateWebMaintenanceRequest(state(), { method: 'POST', pathname: '/api/demo/cases' }),
    ).toEqual({ action: 'allow' });
  });

  it('blocks normal pages and APIs with 503 in full mode', () => {
    const full = state({ mode: 'full', message: 'We will be right back.' });
    const page = evaluateWebMaintenanceRequest(full, { method: 'GET', pathname: '/login' });
    expect(page).toMatchObject({
      action: 'block',
      status: 503,
      code: 'maintenance_full',
      isApi: false,
    });
    if (page.action === 'block') expect(page.message).toBe('We will be right back.');

    const api = evaluateWebMaintenanceRequest(full, {
      method: 'GET',
      pathname: '/api/demo/cases',
    });
    expect(api).toMatchObject({
      action: 'block',
      status: 503,
      code: 'maintenance_full',
      isApi: true,
    });
  });

  it('uses a safe default message when none is set', () => {
    const decision = evaluateWebMaintenanceRequest(state({ mode: 'full' }), {
      method: 'GET',
      pathname: '/',
    });
    expect(decision.action).toBe('block');
    if (decision.action === 'block') expect(decision.message).toMatch(/maintenance/i);
  });

  it.each(['/api/health', '/api/ready'])('keeps %s reachable in full mode', (pathname) => {
    expect(
      evaluateWebMaintenanceRequest(state({ mode: 'full' }), { method: 'GET', pathname }),
    ).toEqual({ action: 'allow' });
  });

  it.each(['/platform', '/platform/pages/abc', '/api/platform', '/api/platform/maintenance'])(
    'keeps operator path %s usable in full mode',
    (pathname) => {
      expect(
        evaluateWebMaintenanceRequest(state({ mode: 'full' }), { method: 'POST', pathname }),
      ).toEqual({ action: 'allow' });
    },
  );

  it('does not treat lookalike paths as health or platform bypasses', () => {
    expect(
      evaluateWebMaintenanceRequest(state({ mode: 'full' }), {
        method: 'GET',
        pathname: '/api/healthcheck',
      }).action,
    ).toBe('block');
    expect(
      evaluateWebMaintenanceRequest(state({ mode: 'full' }), {
        method: 'GET',
        pathname: '/platform-admin',
      }).action,
    ).toBe('block');
  });

  it('read_only allows GET/HEAD pages and APIs', () => {
    const readOnly = state({ mode: 'read_only' });
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(
        evaluateWebMaintenanceRequest(readOnly, { method, pathname: '/api/demo/cases' }),
      ).toEqual({ action: 'allow' });
    }
    expect(
      evaluateWebMaintenanceRequest(readOnly, { method: 'GET', pathname: '/demo/dashboard' }),
    ).toEqual({ action: 'allow' });
  });

  it('read_only blocks state-changing API requests with clear 403 JSON semantics', () => {
    const readOnly = state({ mode: 'read_only', message: 'Nightly read-only window.' });
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const decision = evaluateWebMaintenanceRequest(readOnly, {
        method,
        pathname: '/api/demo/cases',
      });
      expect(decision).toMatchObject({
        action: 'block',
        status: 403,
        code: 'maintenance_read_only',
        isApi: true,
      });
      if (decision.action === 'block') {
        expect(decision.error).toMatch(/read-only/i);
        expect(decision.message).toMatch(/read-only/i);
      }
    }
  });

  it('read_only blocks non-GET page mutations too', () => {
    expect(
      evaluateWebMaintenanceRequest(state({ mode: 'read_only' }), {
        method: 'POST',
        pathname: '/demo/settings',
      }),
    ).toMatchObject({ action: 'block', status: 403, code: 'maintenance_read_only', isApi: false });
  });
});

describe('renderMaintenanceHtml', () => {
  it('escapes the operator message to prevent HTML injection', () => {
    const html = renderMaintenanceHtml('<script>alert("x")</script>');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<title>Service maintenance</title>');
  });

  it('renders the default message when none is given', () => {
    expect(renderMaintenanceHtml(null)).toContain('maintenance');
  });
});

describe('parseWebMaintenanceInput', () => {
  it('accepts off, read_only, full and normalizes off', () => {
    expect(parseWebMaintenanceInput({ mode: 'off', message: 'x', expires_at: null }, NOW)).toEqual({
      ok: true,
      value: { mode: 'off', message: null, expiresAt: null },
    });
    expect(
      parseWebMaintenanceInput(
        { mode: 'read_only', message: '  Read only  ', expires_at: '2026-12-14T13:00:00.000Z' },
        NOW,
      ),
    ).toEqual({
      ok: true,
      value: {
        mode: 'read_only',
        message: 'Read only',
        expiresAt: '2026-12-14T13:00:00.000Z',
      },
    });
  });

  it('rejects unknown modes, long messages and past expiries', () => {
    expect(parseWebMaintenanceInput({ mode: 'pause' }, NOW).ok).toBe(false);
    expect(parseWebMaintenanceInput({ mode: 'full', message: 'x'.repeat(501) }, NOW).ok).toBe(false);
    expect(
      parseWebMaintenanceInput({ mode: 'full', expires_at: '2026-12-14T11:00:00.000Z' }, NOW).ok,
    ).toBe(false);
    expect(parseWebMaintenanceInput({ mode: 'full', expires_at: 'not-a-date' }, NOW).ok).toBe(false);
    expect(parseWebMaintenanceInput(null, NOW).ok).toBe(false);
  });
});
