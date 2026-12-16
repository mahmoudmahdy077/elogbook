import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  budgetForRoute,
  collectRouteSizes,
  evaluateBudgets,
  formatReport,
  parseManifestFile,
} from '../verify-bundle-budget.mjs';

const dirs = [];

function makeFixture({ chunkBytes = 2048, includeRequired = true, extraRoutes = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bundle-budget-'));
  dirs.push(root);
  const nextDir = join(root, '.next');
  mkdirSync(join(nextDir, 'static', 'chunks'), { recursive: true });
  mkdirSync(join(nextDir, 'server', 'app', 'login'), { recursive: true });
  writeFileSync(join(nextDir, 'static', 'chunks', 'a.js'), 'a'.repeat(chunkBytes));
  writeFileSync(join(nextDir, 'static', 'chunks', 'b.js'), 'b'.repeat(Math.floor(chunkBytes / 2)));

  const routesManifest = { '/login/page': '/login' };
  for (const route of extraRoutes) routesManifest[`/${route}/page`] = `/${route}`;
  if (includeRequired) {
    mkdirSync(join(nextDir, 'server', 'app', 'page'), { recursive: true });
    routesManifest['/page'] = '/';
  }
  writeFileSync(join(nextDir, 'app-path-routes-manifest.json'), JSON.stringify(routesManifest));

  const manifest = {
    entryJSFiles: {
      '[project]/apps/web/app/layout': ['static/chunks/a.js'],
      '[project]/apps/web/app/login/page': ['static/chunks/a.js', 'static/chunks/b.js'],
    },
  };
  writeFileSync(
    join(nextDir, 'server', 'app', 'login', 'page_client-reference-manifest.js'),
    `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\nglobalThis.__RSC_MANIFEST["/login/page"] = ${JSON.stringify(manifest)};\n`,
  );
  if (includeRequired) {
    writeFileSync(
      join(nextDir, 'server', 'app', 'page_client-reference-manifest.js'),
      `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\nglobalThis.__RSC_MANIFEST["/page"] = ${JSON.stringify({
        entryJSFiles: { '[project]/apps/web/app/page': ['static/chunks/a.js'] },
      })};\n`,
    );
  }
  return nextDir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('verify-bundle-budget', () => {
  it('parses the emitted manifest and sums unique first-load chunks only once', () => {
    const nextDir = makeFixture({ chunkBytes: 2048 });
    const { routes } = collectRouteSizes(nextDir);
    expect(routes['/login'].rawBytes).toBe(2048 + 1024);
    expect(routes['/login'].chunks).toEqual(['static/chunks/a.js', 'static/chunks/b.js']);
    expect(routes['/login'].gzipBytes).toBeGreaterThan(0);
    expect(routes['/'].rawBytes).toBe(2048);
    const raw = parseManifestFile(
      join(nextDir, 'server', 'app', 'login', 'page_client-reference-manifest.js'),
    );
    expect(Object.keys(raw.entryJSFiles)).toHaveLength(2);
  });

  it('passes routes inside budget and fails the ones over it', () => {
    const nextDir = makeFixture({ chunkBytes: 2048, extraRoutes: ['big'] });
    // Point the extra route's manifest at both chunks so /big gets 3 KB.
    mkdirSync(join(nextDir, 'server', 'app', 'big'), { recursive: true });
    writeFileSync(
      join(nextDir, 'server', 'app', 'big', 'page_client-reference-manifest.js'),
      `globalThis.__RSC_MANIFEST["/big/page"] = ${JSON.stringify({
        entryJSFiles: { page: ['static/chunks/a.js', 'static/chunks/b.js'] },
      })};\n`,
    );
    const { routes } = collectRouteSizes(nextDir);
    const result = evaluateBudgets(routes, {
      defaultMaxKb: 4,
      routes: { '/': 2, '/login': 4, '/big': 2 },
      requiredRoutes: ['/', '/login'],
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toContain('/big');
    expect(result.rows.find((r) => r.route === '/login').over).toBe(false);
    expect(formatReport(result)).toContain('Bundle budget: FAIL');
  });

  it('fails when a required route is missing from the build', () => {
    const nextDir = makeFixture({ includeRequired: false });
    const { routes } = collectRouteSizes(nextDir);
    const result = evaluateBudgets(routes, {
      defaultMaxKb: 100,
      routes: {},
      requiredRoutes: ['/login', '/platform'],
    });
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(['/platform']);
    expect(budgetForRoute('/login', { defaultMaxKb: 100, routes: { '/login': 50 } })).toBe(50);
    expect(budgetForRoute('/other', { defaultMaxKb: 100, routes: { '/login': 50 } })).toBe(100);
  });
});
