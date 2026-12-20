/**
 * Platform-wide web announcements — pure types, validation and display
 * filtering shared by API routes, the platform console and the banner.
 */

export const ANNOUNCEMENT_SEVERITIES = ['info', 'warning', 'critical'] as const;
export type AnnouncementSeverity = (typeof ANNOUNCEMENT_SEVERITIES)[number];

export const MAX_ACTIVE_ANNOUNCEMENTS = 5;

export interface WebAnnouncement {
  id: string;
  title: string;
  body: string;
  severity: AnnouncementSeverity;
  active: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  revision: number;
  /** Target tenant UUID, or null when the announcement is platform-wide. */
  tenantId: string | null;
}

export interface LiveWebAnnouncement {
  id: string;
  title: string;
  body: string;
  severity: AnnouncementSeverity;
}

function isSeverity(value: unknown): value is AnnouncementSeverity {
  return (
    typeof value === 'string' &&
    (ANNOUNCEMENT_SEVERITIES as readonly string[]).includes(value)
  );
}

function asIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function parseWebAnnouncementRow(row: unknown): WebAnnouncement | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.title !== 'string' || typeof r.body !== 'string') {
    return null;
  }
  const title = r.title.trim();
  const body = r.body.trim();
  if (!title || !body) return null;
  if (!isSeverity(r.severity)) return null;
  const revision =
    typeof r.revision === 'number' && Number.isFinite(r.revision) && r.revision >= 1
      ? Math.floor(r.revision)
      : 1;
  const tenantId =
    typeof r.tenant_id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.tenant_id)
      ? r.tenant_id
      : null;
  return {
    id: r.id,
    title: title.slice(0, 120),
    body: body.slice(0, 1000),
    severity: r.severity,
    active: r.active === true,
    startsAt: asIso(r.starts_at),
    expiresAt: asIso(r.expires_at),
    revision,
    tenantId,
  };
}

/** Filter rows to what a web user should see right now, highest severity first. */
export function selectLiveAnnouncements(
  rows: unknown[],
  now: Date = new Date(),
): LiveWebAnnouncement[] {
  const t = now.getTime();
  const rank: Record<AnnouncementSeverity, number> = { critical: 0, warning: 1, info: 2 };
  const live: { item: LiveWebAnnouncement; createdOrder: number }[] = [];
  rows.forEach((row, index) => {
    const parsed = parseWebAnnouncementRow(row);
    if (!parsed || !parsed.active) return;
    if (parsed.startsAt && Date.parse(parsed.startsAt) > t) return;
    if (parsed.expiresAt && Date.parse(parsed.expiresAt) <= t) return;
    live.push({
      item: {
        id: parsed.id,
        title: parsed.title,
        body: parsed.body,
        severity: parsed.severity,
      },
      createdOrder: index,
    });
  });
  live.sort(
    (a, b) => rank[a.item.severity] - rank[b.item.severity] || a.createdOrder - b.createdOrder,
  );
  return live.slice(0, MAX_ACTIVE_ANNOUNCEMENTS).map((entry) => entry.item);
}

/**
 * Parse rows returned by the public `get_active_web_announcements()` /
 * `get_active_web_announcements_for_tenant()` RPCs.
 * The RPC already filters to active rows within their time window and omits
 * the `active` column, so mark each object row active before applying the
 * shared whitelist/ordering logic. Non-object rows are passed through and
 * rejected by the parser.
 */
export function selectLiveAnnouncementsFromRpc(
  rows: unknown,
  now: Date = new Date(),
): LiveWebAnnouncement[] {
  if (!Array.isArray(rows)) return [];
  const normalized = rows.map((row) =>
    row && typeof row === 'object' && !Array.isArray(row)
      ? { ...(row as Record<string, unknown>), active: true }
      : row,
  );
  return selectLiveAnnouncements(normalized, now);
}

export interface AnnouncementInput {
  id: string | null;
  title: string;
  body: string;
  severity: AnnouncementSeverity;
  active: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  /** Target tenant UUID, or null when the announcement is platform-wide. */
  tenantId: string | null;
}

export type ParseAnnouncementInputResult =
  | { ok: true; value: AnnouncementInput }
  | { ok: false; error: string };

export function parseAnnouncementInput(
  body: unknown,
  now: Date = new Date(),
): ParseAnnouncementInputResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object' };
  }
  const r = body as Record<string, unknown>;

  let id: string | null = null;
  if (r.id !== null && r.id !== undefined && r.id !== '') {
    if (typeof r.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.id)) {
      return { ok: false, error: 'id must be a UUID or null' };
    }
    id = r.id;
  }

  if (typeof r.title !== 'string') return { ok: false, error: 'title is required' };
  const title = r.title.trim();
  if (title.length < 1 || title.length > 120) {
    return { ok: false, error: 'title must be 1 to 120 characters' };
  }

  if (typeof r.body !== 'string') return { ok: false, error: 'body is required' };
  const text = r.body.trim();
  if (text.length < 1 || text.length > 1000) {
    return { ok: false, error: 'body must be 1 to 1000 characters' };
  }

  const severity = r.severity ?? 'info';
  if (!isSeverity(severity)) {
    return {
      ok: false,
      error: `severity must be one of: ${ANNOUNCEMENT_SEVERITIES.join(', ')}`,
    };
  }

  if (r.active !== undefined && typeof r.active !== 'boolean') {
    return { ok: false, error: 'active must be a boolean' };
  }
  const active = r.active !== false;

  let startsAt: string | null = null;
  if (r.starts_at !== null && r.starts_at !== undefined && r.starts_at !== '') {
    if (typeof r.starts_at !== 'string') {
      return { ok: false, error: 'starts_at must be an ISO date or null' };
    }
    const parsed = Date.parse(r.starts_at);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'starts_at must be an ISO date or null' };
    }
    startsAt = new Date(parsed).toISOString();
  }

  let expiresAt: string | null = null;
  if (r.expires_at !== null && r.expires_at !== undefined && r.expires_at !== '') {
    if (typeof r.expires_at !== 'string') {
      return { ok: false, error: 'expires_at must be an ISO date or null' };
    }
    const parsed = Date.parse(r.expires_at);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'expires_at must be an ISO date or null' };
    }
    if (active && parsed <= now.getTime()) {
      return { ok: false, error: 'expires_at must be in the future' };
    }
    expiresAt = new Date(parsed).toISOString();
  }

  if (expiresAt && startsAt && Date.parse(expiresAt) <= Date.parse(startsAt)) {
    return { ok: false, error: 'expires_at must be after starts_at' };
  }

  let tenantId: string | null = null;
  if (r.tenant_id !== null && r.tenant_id !== undefined && r.tenant_id !== '') {
    if (
      typeof r.tenant_id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.tenant_id)
    ) {
      return { ok: false, error: 'tenant_id must be a UUID or null' };
    }
    tenantId = r.tenant_id;
  }

  return {
    ok: true,
    value: { id, title, body: text, severity, active, startsAt, expiresAt, tenantId },
  };
}
