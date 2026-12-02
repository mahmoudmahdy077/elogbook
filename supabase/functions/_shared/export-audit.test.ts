import { assertEquals, assertMatch } from 'jsr:@std/assert';
import { buildExportAuditRows, buildResourceAuditRows, resolveExportIdentity } from './export-audit.ts';

const TENANT = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000a2';
const CASE_A = '00000000-0000-4000-8000-0000000000b1';
const CASE_B = '00000000-0000-4000-8000-0000000000b2';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.test('one audit row per exported case, each carrying a single uuid', () => {
  const rows = buildExportAuditRows(TENANT, USER, [CASE_A, CASE_B], 'Mariam Hassan');

  assertEquals(rows.length, 2, 'every exported case gets its own audit row');
  assertEquals(rows.map((r) => r.resource_id), [CASE_A, CASE_B]);
  for (const row of rows) {
    assertMatch(row.resource_id, UUID, 'resource_id is the audit_logs uuid column');
    assertEquals(row.action, 'pdf_export');
    assertEquals(row.resource_type, 'case_entries');
    assertEquals(row.tenant_id, TENANT);
    assertEquals(row.user_id, USER);
    assertEquals(row.changes.case_count, 2);
    assertEquals(row.changes.format, 'pdf');
  }
});

Deno.test('the document header comes from the profile, not the request body', () => {
  const identity = resolveExportIdentity(
    { full_name: 'Mariam Hassan', tenants: { slug: 'demo' } },
    { resident_name: 'Forged Name', tenant: 'other-tenant' },
  );

  assertEquals(identity, { residentName: 'Mariam Hassan', tenantLabel: 'demo' });
});

Deno.test('a missing profile leaves the header empty rather than echoing the body', () => {
  const identity = resolveExportIdentity(null, { resident_name: 'Forged Name', tenant: 'other-tenant' });

  assertEquals(identity, { residentName: '', tenantLabel: '' });
});

Deno.test('a joined tenants array is read as the caller tenant', () => {
  const identity = resolveExportIdentity(
    { full_name: 'Mariam Hassan', tenants: [{ slug: 'demo' }] },
    { resident_name: 'x', tenant: 'y' },
  );

  assertEquals(identity.tenantLabel, 'demo');
});

Deno.test('the WebADS export gets one row per resident, each carrying a uuid', () => {
  const rows = buildResourceAuditRows({
    tenantId: TENANT,
    userId: USER,
    action: 'webads_export',
    resourceType: 'case_entries',
    resourceIds: [CASE_A, CASE_B],
    changes: { resident_count: 2, case_count: 5, format: 'webads_xml' },
  });

  assertEquals(rows.length, 2);
  assertEquals(rows.map((r) => r.resource_id), [CASE_A, CASE_B]);
  for (const row of rows) {
    assertMatch(row.resource_id, UUID);
    assertEquals(row.action, 'webads_export');
    assertEquals(row.changes.case_count, 5);
  }
});
