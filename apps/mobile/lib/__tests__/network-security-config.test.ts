import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// The XML is emitted by the Expo config plugin during prebuild. Testing the
// plugin output directly means CI fails if the plugin is not registered or
// stops producing a valid config — not silently skips as before.

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');
const requirePlugin = createRequire(import.meta.url);

interface PluginModule {
  NETWORK_SECURITY_CONFIG_XML: string;
  writeNetworkSecurityConfig: (projectRoot: string) => string;
}

const plugin = requirePlugin('../../plugins/with-network-security-config.js') as PluginModule;
const generatedDir = mkdtempSync(join(tmpdir(), 'elogbook-nsc-'));

afterAll(() => {
  rmSync(generatedDir, { recursive: true, force: true });
});

describe('Android network_security_config', () => {
  it('is emitted by the registered config plugin', () => {
    const file = plugin.writeNetworkSecurityConfig(generatedDir);
    const xml = readFileSync(file, 'utf8');
    expect(file.endsWith(join('app', 'src', 'main', 'res', 'xml', 'network_security_config.xml'))).toBe(true);
    expect(xml).toMatch(/cleartextTrafficPermitted="false"/);
    expect(xml).toMatch(/<domain[^>]*>supabase\.co<\/domain>/);
    expect(xml).toMatch(/includeSubdomains="true"/);
    expect(xml).not.toMatch(/<pin digest="SHA-1">/);
  });

  it('declares at least two SHA-256 pins', () => {
    const pins = plugin.NETWORK_SECURITY_CONFIG_XML.match(/<pin digest="SHA-256">/g) ?? [];
    expect(pins.length).toBeGreaterThanOrEqual(2);
  });

  it('registers the plugin in app.json', () => {
    const appJson = JSON.parse(readFileSync(join(mobileRoot, 'app.json'), 'utf8'));
    expect(appJson.expo.plugins).toContain('./plugins/with-network-security-config');
  });

  it('references the emitted path from expo-build-properties', () => {
    const appJson = JSON.parse(readFileSync(join(mobileRoot, 'app.json'), 'utf8'));
    const buildPropsPlugin = appJson.expo.plugins.find(
      (p: unknown) => Array.isArray(p) && p[0] === 'expo-build-properties',
    );
    const config = buildPropsPlugin?.[1] as Record<string, unknown> | undefined;
    const android = config?.android as Record<string, unknown> | undefined;
    expect(android?.networkSecurityConfig).toMatch(/network_security_config\.xml$/);
  });
});
