/**
 * Web maintenance mode — pure state/decision helpers shared by the proxy
 * (apps/web/middleware.ts via lib/supabase/middleware.ts) and tests.
 *
 * State lives in the `platform_web_maintenance` singleton and is read through
 * the `get_web_maintenance_state()` RPC so signed-out requests can see it
 * without exposing the table. Keep this file free of server-only imports so it
 * is safe in the Edge middleware bundle.
 */

export const WEB_MAINTENANCE_MODES = ['off', 'read_only', 'full'] as const;
export type WebMaintenanceMode = (typeof WEB_MAINTENANCE_MODES)[number];

export interface WebMaintenanceState {
  mode: WebMaintenanceMode;
  message: string | null;
  expiresAt: string | null;
  revision: number;
}

export const WEB_MAINTENANCE_OFF: WebMaintenanceState = {
  mode: 'off',
  message: null,
  expiresAt: null,
  revision: 0,
};

export const DEFAULT_FULL_MAINTENANCE_MESSAGE =
  'The service is currently undergoing maintenance. Please try again shortly.';

export const DEFAULT_READ_ONLY_MESSAGE =
  'The service is in read-only maintenance mode. Changes are temporarily disabled.';

function isMode(value: unknown): value is WebMaintenanceMode {
  return typeof value === 'string' && (WEB_MAINTENANCE_MODES as readonly string[]).includes(value);
}

function asIsoString(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/**
 * Parse a row (or RPC jsonb) into a state. Anything malformed degrades to off.
 * An expired window is treated as off using the supplied clock (default now).
 */
export function parseWebMaintenanceState(
  row: unknown,
  now: Date = new Date(),
): WebMaintenanceState {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { ...WEB_MAINTENANCE_OFF };
  const record = row as Record<string, unknown>;
  const mode = isMode(record.mode) ? record.mode : 'off';
  const message =
    typeof record.message === 'string' && record.message.trim()
      ? record.message.trim().slice(0, 500)
      : null;
  const expiresAt = asIsoString(record.expires_at);
  const revision =
    typeof record.revision === 'number' && Number.isFinite(record.revision) && record.revision >= 0
      ? Math.floor(record.revision)
      : 0;

  const expired = expiresAt !== null && Date.parse(expiresAt) <= now.getTime();
  if (mode === 'off' || expired) {
    return { mode: 'off', message: null, expiresAt, revision };
  }
  return { mode, message, expiresAt, revision };
}

export function isHealthProbePath(pathname: string): boolean {
  return pathname === '/api/health' || pathname === '/api/ready';
}

/**
 * Operator paths that must stay usable during full maintenance so a platform
 * admin can turn it off. Exact segment match only — /platform-admin is not a
 * bypass.
 */
export function isPlatformOperatorPath(pathname: string): boolean {
  return (
    pathname === '/platform' ||
    pathname.startsWith('/platform/') ||
    pathname === '/api/platform' ||
    pathname.startsWith('/api/platform/')
  );
}

export type WebMaintenanceDecision =
  | { action: 'allow' }
  | {
      action: 'block';
      status: 503 | 403;
      kind: 'full' | 'read_only';
      code: 'maintenance_full' | 'maintenance_read_only';
      error: string;
      message: string;
      isApi: boolean;
    };

/**
 * Central request decision. `full` blocks normal pages and APIs with 503;
 * `read_only` allows safe methods and blocks state changes with 403. Health
 * probes and platform operator paths are always allowed.
 */
export function evaluateWebMaintenanceRequest(
  state: WebMaintenanceState,
  request: { method: string; pathname: string },
): WebMaintenanceDecision {
  if (state.mode === 'off') return { action: 'allow' };
  const { pathname } = request;
  if (isHealthProbePath(pathname) || isPlatformOperatorPath(pathname)) {
    return { action: 'allow' };
  }
  const isApi = pathname === '/api' || pathname.startsWith('/api/');
  const method = request.method.toUpperCase();

  if (state.mode === 'full') {
    const message = state.message?.trim() || DEFAULT_FULL_MAINTENANCE_MESSAGE;
    return {
      action: 'block',
      status: 503,
      kind: 'full',
      code: 'maintenance_full',
      error: message,
      message,
      isApi,
    };
  }

  // read_only: safe methods keep working (pages remain browsable).
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { action: 'allow' };
  }
  const detail = state.message?.trim();
  const detailSuffix = detail ? ` ${detail}` : '';
  return {
    action: 'block',
    status: 403,
    kind: 'read_only',
    code: 'maintenance_read_only',
    error: `${DEFAULT_READ_ONLY_MESSAGE}${detailSuffix}`,
    message: `${DEFAULT_READ_ONLY_MESSAGE}${detailSuffix}`,
    isApi,
  };
}

export type ParseWebMaintenanceInputResult =
  | {
      ok: true;
      value: { mode: WebMaintenanceMode; message: string | null; expiresAt: string | null };
    }
  | { ok: false; error: string };

export function parseWebMaintenanceInput(
  body: unknown,
  now: Date = new Date(),
): ParseWebMaintenanceInputResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object' };
  }
  const record = body as Record<string, unknown>;
  if (!isMode(record.mode)) {
    return { ok: false, error: `mode must be one of: ${WEB_MAINTENANCE_MODES.join(', ')}` };
  }

  let message: string | null = null;
  if (record.message !== null && record.message !== undefined) {
    if (typeof record.message !== 'string') {
      return { ok: false, error: 'message must be a string or null' };
    }
    const trimmed = record.message.trim();
    if (trimmed.length > 500) {
      return { ok: false, error: 'message must be 500 characters or fewer' };
    }
    message = trimmed || null;
  }

  if (record.mode === 'off') {
    return { ok: true, value: { mode: 'off', message: null, expiresAt: null } };
  }

  let expiresAt: string | null = null;
  if (record.expires_at !== null && record.expires_at !== undefined && record.expires_at !== '') {
    if (typeof record.expires_at !== 'string') {
      return { ok: false, error: 'expires_at must be an ISO date or null' };
    }
    const parsed = Date.parse(record.expires_at);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'expires_at must be an ISO date or null' };
    }
    if (parsed <= now.getTime()) {
      return { ok: false, error: 'expires_at must be in the future' };
    }
    expiresAt = new Date(parsed).toISOString();
  }

  return { ok: true, value: { mode: record.mode, message, expiresAt } };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Self-contained maintenance page returned by the proxy in full mode. */
export function renderMaintenanceHtml(message: string | null): string {
  const text = escapeHtml(message?.trim() || DEFAULT_FULL_MAINTENANCE_MESSAGE);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Service maintenance</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f7f9;color:#111827;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:32rem;margin:1.5rem;padding:2rem;background:#fff;border:1px solid #e5e7eb;border-radius:12px}
h1{font-size:1.375rem;line-height:1.25;margin:0 0 .75rem}
p{margin:0;color:#374151}
</style>
</head>
<body>
<main>
<h1>Service maintenance</h1>
<p role="status">${text}</p>
</main>
</body>
</html>`;
}
