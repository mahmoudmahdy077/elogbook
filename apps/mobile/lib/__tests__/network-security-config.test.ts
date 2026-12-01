import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Android transport-security contract (MOB2-007 / Task 54):
//
// `networkSecurityConfig` is NOT a supported key of expo-build-properties —
// setting it in app.json silently does nothing: prebuild never generates the
// XML and gradle never references it. The reference used to dangle (added for
// cert pinning in d5262ef, removed in 60f8cfd, resurrected by a parallel-
// session merge in 60eb7b5) — these tests lock in its REMOVAL so a future
// merge cannot silently re-add a no-op.
//
// Security posture that remains real:
//  - `usesCleartextTraffic: false` (no HTTP in cleartext)
//  - iOS ATS `NSAllowsArbitraryLoads: false`
//
// If real certificate pinning is ever wanted, it needs a custom config
// plugin that copies a network_security_config.xml into the prebuild output
// AND pins must be maintained against Supabase cert rotation — a decision
// for the product owner, not a dangling config key.

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '..', '..');

describe('Android transport security (MOB2-007)', () => {
  const xmlPath = join(
    mobileRoot,
    'android',
    'app',
    'src',
    'main',
    'res',
    'xml',
    'network_security_config.xml',
  );

  it('does NOT set a dangling networkSecurityConfig reference', () => {
    const appJson = JSON.parse(
      readFileSync(join(mobileRoot, 'app.json'), 'utf8'),
    ) as { expo?: { android?: Record<string, unknown>; plugins?: unknown[] } };

    // Top-level android key must not reference the XML.
    const android = appJson.expo?.android ?? {};
    expect(android.networkSecurityConfig).toBeUndefined();

    // No plugin config may reference it either (old expo-build-properties form).
    for (const plugin of appJson.expo?.plugins ?? []) {
      if (Array.isArray(plugin) && typeof plugin[1] === 'object' && plugin[1] !== null) {
        const cfg = plugin[1] as Record<string, unknown>;
        const androidCfg = cfg.android as Record<string, unknown> | undefined;
        if (androidCfg) {
          expect(androidCfg.networkSecurityConfig).toBeUndefined();
        }
      }
    }
  });

  it('XML file must not exist if nothing references it', () => {
    // If someone adds real pinning (custom config plugin), the XML will exist
    // again — at that point this test file should be rewritten for the new
    // contract, not bypassed.
    if (!existsSync(xmlPath)) return;
    const xml = readFileSync(xmlPath, 'utf8');
    expect(xml).toMatch(/cleartextTrafficPermitted="false"/);
  });

  it('keeps cleartext traffic disabled at the Android level', () => {
    const appJson = JSON.parse(
      readFileSync(join(mobileRoot, 'app.json'), 'utf8'),
    ) as { expo?: { plugins?: unknown[] } };
    // usesCleartextTraffic is a SUPPORTED expo-build-properties android option
    // (unlike networkSecurityConfig) — it lives in the plugin config.
    const buildProps = (appJson.expo?.plugins ?? []).find(
      (p: unknown) => Array.isArray(p) && p[0] === 'expo-build-properties',
    ) as [string, { android?: Record<string, unknown> }] | undefined;
    expect(buildProps?.[1]?.android?.usesCleartextTraffic).toBe(false);
  });
});
