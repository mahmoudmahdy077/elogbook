/**
 * Expo config plugin — emit Android network_security_config.xml during prebuild.
 *
 * app.json's expo-build-properties entry points at
 * `./android/app/src/main/res/xml/network_security_config.xml`, but `android/`
 * is generated: without this plugin the file never exists and the reference is
 * broken. Pins are the Supabase chain observed on 2026-11-30 (leaf + WE1
 * intermediate + GTS Root R4). Re-check them before the pin-set expiration.
 */

const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

const LEAF_PIN = 'B9zUXavotYYIs217h2OZnCqCTp2vB/2pNC1zDijcIAo=';
const INTERMEDIATE_PIN = 'kIdp6NNEd8wsugYyyIYFsi1ylMCED3hZbSR8ZFsa/A4=';
const ROOT_PIN = 'mEflZT5enoR1FuXLgYYGqnVEoZvmf9c2bVBpiOjYQ0c=';

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="false">
    <domain includeSubdomains="true">supabase.co</domain>
    <pin-set expiration="2028-01-01">
      <pin digest="SHA-256">${LEAF_PIN}</pin>
      <pin digest="SHA-256">${INTERMEDIATE_PIN}</pin>
      <pin digest="SHA-256">${ROOT_PIN}</pin>
    </pin-set>
  </domain-config>
</network-security-config>
`;

function writeNetworkSecurityConfig(projectRoot) {
  const dir = path.join(projectRoot, 'app', 'src', 'main', 'res', 'xml');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'network_security_config.xml');
  fs.writeFileSync(file, NETWORK_SECURITY_CONFIG_XML, 'utf8');
  return file;
}

module.exports = function withNetworkSecurityConfig(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      writeNetworkSecurityConfig(cfg.modRequest.platformProjectRoot);
      return cfg;
    },
  ]);
};

module.exports.NETWORK_SECURITY_CONFIG_XML = NETWORK_SECURITY_CONFIG_XML;
module.exports.writeNetworkSecurityConfig = writeNetworkSecurityConfig;
