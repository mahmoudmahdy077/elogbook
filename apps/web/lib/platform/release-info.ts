/**
 * Read-only release metadata for the platform console.
 *
 * Only an allowlist of runtime variables is read. Values are validated and
 * normalised before rendering, so arbitrary environment variables (secrets,
 * tokens, connection strings) can never reach the panel.
 */

export interface ReleaseInfo {
  environment: 'production' | 'preview' | 'development' | 'unknown';
  version: string | null;
  commitSha: string | null;
  commitShort: string | null;
  branch: string | null;
  commitMessage: string | null;
  deploymentId: string | null;
  deploymentUrl: string | null;
  region: string | null;
  builtAt: string | null;
}

type EnvRecord = Record<string, string | undefined>;

const HEX_SHA = /^[0-9a-f]{7,40}$/i;
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const SAFE_REF = /^[A-Za-z0-9._/-]{1,120}$/;
const SAFE_REGION = /^[a-z]{2,6}[0-9]?(-[a-z0-9]{1,12})?$/i;
const SAFE_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,40}$/;

function cleanText(raw: string | undefined, max: number): string | null {
  if (!raw) return null;
  // Strip control characters and collapse whitespace; keep the first line only.
  const firstLine = raw.split(/[\r\n]+/)[0] ?? '';
  let printable = '';
  for (const ch of firstLine) {
    const code = ch.charCodeAt(0);
    printable += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  const cleaned = printable.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

function parseEnvironment(raw: string | undefined): ReleaseInfo['environment'] {
  const value = raw?.trim().toLowerCase();
  if (value === 'production' || value === 'preview' || value === 'development') return value;
  return 'unknown';
}

function parseSha(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value || !HEX_SHA.test(value)) return null;
  return value.toLowerCase();
}

function parseUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
    const url = new URL(withScheme);
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!url.hostname || !url.hostname.includes('.')) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function parseBuiltAt(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function readReleaseInfo(env: EnvRecord = process.env): ReleaseInfo {
  const commitSha = parseSha(env.VERCEL_GIT_COMMIT_SHA);
  const ref = env.VERCEL_GIT_COMMIT_REF?.trim();
  const branch = ref && SAFE_REF.test(ref) ? ref : null;
  const deploymentIdRaw = env.VERCEL_DEPLOYMENT_ID?.trim();
  const deploymentId =
    deploymentIdRaw && SAFE_ID.test(deploymentIdRaw) ? deploymentIdRaw : null;
  const regionRaw = env.VERCEL_REGION?.trim();
  const region = regionRaw && SAFE_REGION.test(regionRaw) ? regionRaw.toLowerCase() : null;
  const versionRaw = env.ELOGBOOK_APP_VERSION?.trim();
  const version = versionRaw && SAFE_VERSION.test(versionRaw) ? versionRaw : null;

  return {
    environment: parseEnvironment(env.VERCEL_ENV),
    version,
    commitSha,
    commitShort: commitSha ? commitSha.slice(0, 7) : null,
    branch,
    commitMessage: cleanText(env.VERCEL_GIT_COMMIT_MESSAGE, 120),
    deploymentId,
    deploymentUrl: parseUrl(env.VERCEL_URL ?? env.VERCEL_PROJECT_PRODUCTION_URL),
    region,
    builtAt: parseBuiltAt(env.ELOGBOOK_BUILD_TIME),
  };
}
