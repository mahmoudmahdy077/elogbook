/**
 * Read-only helpers for tenant branding history. The database denies direct
 * reads of tenant_theme_revisions to authenticated users, so server code reads
 * through the service-role client and passes rows through this allowlist before
 * rendering them.
 */

export const THEME_REVISION_CONFIG_KEYS = [
  'logo_url',
  'primary_color',
  'footer_text',
  'institution_name',
  'density',
] as const;

export type ThemeRevisionConfig = Partial<Record<(typeof THEME_REVISION_CONFIG_KEYS)[number], string>>;

export interface ThemeRevision {
  id: string;
  version: number;
  createdAt: string;
  config: ThemeRevisionConfig;
}

export const THEME_REVISIONS_PAGE_LIMIT = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Keep only the known branding fields with non-empty string values. */
export function sanitizeThemeConfig(config: unknown): ThemeRevisionConfig {
  if (!isRecord(config)) return {};
  const clean: ThemeRevisionConfig = {};
  for (const key of THEME_REVISION_CONFIG_KEYS) {
    const value = config[key];
    if (typeof value === 'string' && value.trim() !== '') {
      clean[key] = value.trim();
    }
  }
  return clean;
}

/** Validate revision rows and return newest first, capped to `limit`. */
export function parseThemeRevisionRows(rows: unknown, limit = THEME_REVISIONS_PAGE_LIMIT): ThemeRevision[] {
  if (!Array.isArray(rows)) return [];
  const revisions: ThemeRevision[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const { id, version, created_at: createdAt, config } = row;
    if (typeof id !== 'string' || !id) continue;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) continue;
    if (typeof createdAt !== 'string' || !createdAt) continue;
    revisions.push({
      id,
      version,
      createdAt,
      config: sanitizeThemeConfig(config),
    });
  }
  revisions.sort((a, b) => b.version - a.version);
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : THEME_REVISIONS_PAGE_LIMIT;
  return revisions.slice(0, cap);
}

/** True when two branding configs are equivalent on the allowlisted fields. */
export function isCurrentThemeRevision(config: unknown, current: unknown): boolean {
  const a = sanitizeThemeConfig(config);
  const b = sanitizeThemeConfig(current);
  return THEME_REVISION_CONFIG_KEYS.every((key) => (a[key] ?? '') === (b[key] ?? ''));
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function logoLabel(value: string): string {
  try {
    const host = new URL(value).hostname;
    return host ? `logo ${host}` : 'logo set';
  } catch {
    return 'logo set';
  }
}

/** One-line summary for the history list, e.g. `color #007AFF · logo example.com`. */
export function describeThemeRevision(config: unknown): string {
  const clean = sanitizeThemeConfig(config);
  const parts: string[] = [];
  if (clean.institution_name) parts.push(`name "${truncate(clean.institution_name, 28)}"`);
  if (clean.primary_color) parts.push(`color ${clean.primary_color}`);
  if (clean.logo_url) parts.push(logoLabel(clean.logo_url));
  if (clean.footer_text) parts.push(`footer "${truncate(clean.footer_text, 28)}"`);
  if (clean.density) parts.push(`density ${clean.density}`);
  return parts.length > 0 ? parts.join(' · ') : 'No custom values';
}

/** Stable UTC timestamp label for revision rows. */
export function formatThemeRevisionDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
