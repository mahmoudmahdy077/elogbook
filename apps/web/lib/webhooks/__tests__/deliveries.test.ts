import { describe, it, expect } from 'vitest';
import {
  ALL_DELIVERY_FILTERS,
  MAX_DELIVERY_EXPORT_ROWS,
  buildDeliveriesCsv,
  buildResponseExcerpt,
  deliveriesExportHref,
  MAX_RESPONSE_EXCERPT_LENGTH,
  deliveryDateRangeBounds,
  deliveriesPageRange,
  deliveryEventOptions,
  deliveryEventTypes,
  deliveryOutcomeClass,
  deliveryOutcomeLabel,
  filterWebhookDeliveries,
  hasDeliveryFilters,
  isValidDateOnly,
  MAX_DELIVERIES_PAGE,
  parseDeliveriesPage,
  parseDeliveryHistoryParams,
  parseDeliveryRow,
  RECENT_DELIVERIES_PAGE_SIZE,
  summarizeRecentDeliveries,
  webhooksHistoryHref,
} from '../deliveries';

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const WH = '33333333-3333-4333-8333-333333333333';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: ID1,
    webhook_id: WH,
    event_type: 'case.approved',
    event_id: 'evt-1',
    request_body: '{"event_type":"case.approved","event_id":"evt-1"}',
    status_code: 200,
    succeeded: true,
    attempted_at: '2026-12-18T01:00:00.000Z',
    completed_at: '2026-12-18T01:00:01.000Z',
    ...overrides,
  };
}

describe('webhook delivery helpers', () => {
  it('parses a valid delivery row', () => {
    expect(parseDeliveryRow(row())).toEqual({
      id: ID1,
      webhookId: WH,
      eventType: 'case.approved',
      statusCode: 200,
      succeeded: true,
      attemptedAt: '2026-12-18T01:00:00.000Z',
      completedAt: '2026-12-18T01:00:01.000Z',
      redeliverable: true,
    });
  });

  it('marks deliveries with missing or truncated stored payloads as not redeliverable', () => {
    expect(parseDeliveryRow(row({ request_body: null }))?.redeliverable).toBe(false);
    expect(parseDeliveryRow(row({ request_body: 'x'.repeat(8000) }))?.redeliverable).toBe(false);
    expect(parseDeliveryRow(row({ event_id: '' }))?.redeliverable).toBe(false);
  });

  it('rejects malformed rows and invalid dates', () => {
    expect(parseDeliveryRow(null)).toBeNull();
    expect(parseDeliveryRow([])).toBeNull();
    expect(parseDeliveryRow(row({ id: 'not-a-uuid' }))).toBeNull();
    expect(parseDeliveryRow(row({ webhook_id: 'nope' }))).toBeNull();
    expect(parseDeliveryRow(row({ event_type: ' ' }))).toBeNull();
    expect(parseDeliveryRow(row({ succeeded: 'yes' }))).toBeNull();
    expect(parseDeliveryRow(row({ attempted_at: 'not-a-date' }))).toBeNull();
  });

  it('keeps missing status/completed as null', () => {
    const parsed = parseDeliveryRow(row({ status_code: null, completed_at: null }));
    expect(parsed?.statusCode).toBeNull();
    expect(parsed?.completedAt).toBeNull();
  });

  it('sorts newest first, filters invalid rows and caps the limit', () => {
    const rows = [
      row({ id: ID1, attempted_at: '2026-12-18T01:00:00.000Z' }),
      row({ id: ID2, attempted_at: '2026-12-18T03:00:00.000Z' }),
      row({ id: 'bad' }),
    ];
    const out = summarizeRecentDeliveries(rows, 1);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe(ID2);
    expect(summarizeRecentDeliveries(rows)).toHaveLength(2);
    expect(summarizeRecentDeliveries('not-an-array')).toEqual([]);
  });

  it('labels outcomes for delivered, failed status and no response', () => {
    expect(deliveryOutcomeLabel({ succeeded: true, statusCode: 200, completedAt: 'x' })).toBe('Delivered (200)');
    expect(deliveryOutcomeLabel({ succeeded: false, statusCode: 500, completedAt: null })).toBe('Failed (500)');
    expect(deliveryOutcomeLabel({ succeeded: false, statusCode: null, completedAt: null })).toBe('No response');
    expect(deliveryOutcomeLabel({ succeeded: false, statusCode: null, completedAt: 'x' })).toBe('Failed');
  });

  it('uses success/danger classes', () => {
    expect(deliveryOutcomeClass({ succeeded: true })).toContain('success');
    expect(deliveryOutcomeClass({ succeeded: false })).toContain('danger');
  });

  it('filters loaded attempts by webhook, outcome and event type', () => {
    const loaded = summarizeRecentDeliveries([
      row({ id: ID1, webhook_id: WH, event_type: 'case.approved', succeeded: true }),
      row({ id: ID2, webhook_id: ID2, event_type: 'case.rejected', succeeded: false, status_code: 500 }),
      row({ id: '55555555-5555-4555-8555-555555555555', webhook_id: WH, event_type: 'case.approved', succeeded: false, status_code: 502 }),
    ]);
    expect(filterWebhookDeliveries(loaded, {})).toHaveLength(3);
    expect(filterWebhookDeliveries(loaded, { webhookId: WH }).every((d) => d.webhookId === WH)).toBe(true);
    expect(filterWebhookDeliveries(loaded, { webhookId: WH })).toHaveLength(2);
    expect(filterWebhookDeliveries(loaded, { outcome: 'succeeded' }).map((d) => d.id)).toEqual([ID1]);
    expect(filterWebhookDeliveries(loaded, { outcome: 'failed', webhookId: WH })).toHaveLength(1);
    expect(filterWebhookDeliveries(loaded, { eventType: 'case.rejected' }).map((d) => d.id)).toEqual([ID2]);
    expect(filterWebhookDeliveries(loaded, { outcome: 'all', eventType: '' })).toHaveLength(3);
  });

  it('filters attempts for deleted webhooks using the known webhook list', () => {
    const loaded = summarizeRecentDeliveries([
      row({ id: ID1, webhook_id: WH }),
      row({ id: ID2, webhook_id: ID2 }),
    ]);
    expect(
      filterWebhookDeliveries(loaded, { onlyDeleted: true, knownWebhookIds: [WH] }).map((d) => d.id),
    ).toEqual([ID2]);
  });

  it('lists distinct event types sorted for the filter select', () => {
    const loaded = summarizeRecentDeliveries([
      row({ id: ID1, event_type: 'case.submitted' }),
      row({ id: ID2, event_type: 'case.approved' }),
      row({ id: '55555555-5555-4555-8555-555555555555', event_type: 'case.approved' }),
    ]);
    expect(deliveryEventTypes(loaded)).toEqual(['case.approved', 'case.submitted']);
  });

  it('parses ?page= safely and clamps invalid values to page 1', () => {
    expect(parseDeliveriesPage(undefined)).toBe(1);
    expect(parseDeliveriesPage('')).toBe(1);
    expect(parseDeliveriesPage('3')).toBe(3);
    expect(parseDeliveriesPage(['4', '9'])).toBe(4);
    expect(parseDeliveriesPage('0')).toBe(1);
    expect(parseDeliveriesPage('-2')).toBe(1);
    expect(parseDeliveriesPage('1.5')).toBe(1);
    expect(parseDeliveriesPage('abc')).toBe(1);
    expect(parseDeliveriesPage('99999')).toBe(MAX_DELIVERIES_PAGE);
  });

  it('computes an inclusive page range with one probe row for hasNext', () => {
    expect(RECENT_DELIVERIES_PAGE_SIZE).toBe(50);
    expect(deliveriesPageRange(1)).toEqual({ from: 0, to: 50 });
    expect(deliveriesPageRange(3)).toEqual({ from: 100, to: 150 });
    expect(deliveriesPageRange(0)).toEqual({ from: 0, to: 50 });
    expect(deliveriesPageRange(Number.NaN)).toEqual({ from: 0, to: 50 });
  });

  it('parses URL filter params safely and ignores invalid values', () => {
    expect(parseDeliveryHistoryParams()).toEqual({ page: 1, ...ALL_DELIVERY_FILTERS });
    expect(
      parseDeliveryHistoryParams({
        page: '2',
        webhook: WH,
        result: 'failed',
        event: 'case.approved',
        from: '2026-12-01',
        to: '2026-12-18',
      }),
    ).toEqual({
      page: 2,
      webhookId: WH,
      onlyDeleted: false,
      outcome: 'failed',
      eventType: 'case.approved',
      from: '2026-12-01',
      to: '2026-12-18',
    });
    expect(parseDeliveryHistoryParams({ webhook: '__deleted__' })).toMatchObject({
      webhookId: null,
      onlyDeleted: true,
      from: null,
      to: null,
    });
    expect(
      parseDeliveryHistoryParams({ webhook: 'bad-id', result: 'maybe', event: 'x'.repeat(101), page: '0' }),
    ).toEqual({ page: 1, ...ALL_DELIVERY_FILTERS });
    expect(
      parseDeliveryHistoryParams({
        from: '2026-02-30',
        to: 'not-a-date',
      }),
    ).toMatchObject({ from: null, to: null });
    expect(parseDeliveryHistoryParams({ from: '2024-02-29' })).toMatchObject({ from: '2024-02-29', to: null });
    expect(parseDeliveryHistoryParams({ event: [' case.submitted ', 'case.rejected'] })).toMatchObject({
      eventType: 'case.submitted',
    });
  });

  it('validates calendar dates and converts inclusive UTC bounds', () => {
    expect(isValidDateOnly('2026-12-18')).toBe(true);
    expect(isValidDateOnly('2024-02-29')).toBe(true);
    expect(isValidDateOnly('2026-02-29')).toBe(false);
    expect(isValidDateOnly('2026-02-30')).toBe(false);
    expect(isValidDateOnly('2026-13-01')).toBe(false);
    expect(isValidDateOnly('18-12-2026')).toBe(false);
    expect(isValidDateOnly(null)).toBe(false);
    expect(deliveryDateRangeBounds('2026-12-01', '2026-12-18')).toEqual({
      fromIso: '2026-12-01T00:00:00.000Z',
      toIso: '2026-12-18T23:59:59.999Z',
    });
    expect(deliveryDateRangeBounds('bad', null)).toEqual({ fromIso: null, toIso: null });
    expect(deliveryDateRangeBounds('2026-12-18', '2026-12-01')).toEqual({
      fromIso: '2026-12-18T00:00:00.000Z',
      toIso: '2026-12-01T23:59:59.999Z',
    });
  });

  it('detects whether any delivery filter is active', () => {
    expect(hasDeliveryFilters(ALL_DELIVERY_FILTERS)).toBe(false);
    expect(hasDeliveryFilters({ ...ALL_DELIVERY_FILTERS, webhookId: WH })).toBe(true);
    expect(hasDeliveryFilters({ ...ALL_DELIVERY_FILTERS, onlyDeleted: true })).toBe(true);
    expect(hasDeliveryFilters({ ...ALL_DELIVERY_FILTERS, outcome: 'failed' })).toBe(true);
    expect(hasDeliveryFilters({ ...ALL_DELIVERY_FILTERS, eventType: 'case.approved' })).toBe(true);
    expect(hasDeliveryFilters({ ...ALL_DELIVERY_FILTERS, from: '2026-12-01' })).toBe(true);
    expect(hasDeliveryFilters({ ...ALL_DELIVERY_FILTERS, to: '2026-12-18' })).toBe(true);
  });

  it('builds history links that preserve filters across pages', () => {
    expect(webhooksHistoryHref('demo', ALL_DELIVERY_FILTERS)).toBe('/demo/admin/webhooks');
    expect(webhooksHistoryHref('demo', ALL_DELIVERY_FILTERS, 3)).toBe('/demo/admin/webhooks?page=3');
    expect(
      webhooksHistoryHref(
        'demo',
        {
          webhookId: WH,
          onlyDeleted: false,
          outcome: 'failed',
          eventType: 'case.approved',
          from: '2026-12-01',
          to: '2026-12-18',
        },
        2,
      ),
    ).toBe(
      `/demo/admin/webhooks?webhook=${WH}&result=failed&event=case.approved&from=2026-12-01&to=2026-12-18&page=2`,
    );
    expect(
      webhooksHistoryHref(
        'demo',
        { ...ALL_DELIVERY_FILTERS, from: 'bad', to: '2026-12-18' },
        1,
      ),
    ).toBe('/demo/admin/webhooks?to=2026-12-18');
    expect(
      webhooksHistoryHref('demo', { ...ALL_DELIVERY_FILTERS, onlyDeleted: true }, Number.NaN),
    ).toBe('/demo/admin/webhooks?webhook=__deleted__');
  });

  it('builds event filter options from subscribed events, loaded rows and the selected event', () => {
    const loaded = summarizeRecentDeliveries([row({ event_type: 'case.rejected' })]);
    expect(
      deliveryEventOptions(
        [{ events: ['case.approved', 'case.submitted'] }, { events: 'not-an-array' }, null],
        loaded,
        'custom.event',
      ),
    ).toEqual(['case.approved', 'case.rejected', 'case.submitted', 'custom.event']);
    expect(deliveryEventOptions([], [])).toEqual([]);
  });
});

describe('webhook delivery response excerpt', () => {
  it('returns null for missing, non-string or blank response bodies', () => {
    expect(buildResponseExcerpt(null)).toBeNull();
    expect(buildResponseExcerpt(undefined)).toBeNull();
    expect(buildResponseExcerpt(123)).toBeNull();
    expect(buildResponseExcerpt({ body: 'ok' })).toBeNull();
    expect(buildResponseExcerpt('')).toBeNull();
    expect(buildResponseExcerpt('  \n\t \r\n ')).toBeNull();
  });

  it('collapses whitespace and preserves harmless plain text', () => {
    expect(buildResponseExcerpt('  {"ok":true,\n  "message":"accepted"}\t ')).toBe(
      '{"ok":true, "message":"accepted"}',
    );
    expect(buildResponseExcerpt('OK')).toBe('OK');
  });

  it('redacts bearer tokens and Authorization header values', () => {
    expect(buildResponseExcerpt('Bearer abc.def-123_XYZ')).toBe('[redacted]');
    expect(buildResponseExcerpt('Authorization: Bearer sk_live_secretvalue')).toBe('[redacted]');
    expect(buildResponseExcerpt('authorization=Basic dXNlcjpwYXNz&ok=1')).toBe('[redacted]&ok=1');
    expect(buildResponseExcerpt('{"Authorization":"Bearer super-secret","ok":true}')).not.toContain(
      'super-secret',
    );
  });

  it('redacts JSON and key=value secrets containing password, secret, token or api_key', () => {
    const json = buildResponseExcerpt(
      '{"user":"ali","password":"hunter2","nested":{"access_token":"tok-123"},"apiKey":"k-999","note":"fine"}',
    );
    expect(json).not.toContain('hunter2');
    expect(json).not.toContain('tok-123');
    expect(json).not.toContain('k-999');
    expect(json).toContain('[redacted]');
    expect(json).toContain('"user":"ali"');
    expect(json).toContain('"note":"fine"');

    const form = buildResponseExcerpt(
      'status=ok&password=hunter2&client_secret=shh&api_key=k-999&refresh_token=tok-123&page=2',
    );
    expect(form).not.toContain('hunter2');
    expect(form).not.toContain('shh');
    expect(form).not.toContain('k-999');
    expect(form).not.toContain('tok-123');
    expect(form).toContain('status=ok');
    expect(form).toContain('page=2');
    expect(form).toContain('[redacted]');
  });

  it('redacts long token-like strings while leaving short identifiers intact', () => {
    const hexToken = ['a1b2c3d4', 'e5f60718', '293a4b5c', '6d7e8f90', '12345678'].join('');
    // Build a fake three-part token at runtime so secret scanners do not
    // mistake this test fixture for a real credential.
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'test-signature'].join('.');
    const out = buildResponseExcerpt(`trace=${hexToken} and ${jwt} request_id=req_12345`);
    expect(out).not.toContain(hexToken);
    expect(out).not.toContain(jwt);
    expect(out).toContain('[redacted]');
    expect(out).toContain('request_id=req_12345');
  });

  it('caps the excerpt at the maximum length after redaction', () => {
    expect(MAX_RESPONSE_EXCERPT_LENGTH).toBe(300);
    const long = `ok ${'a'.repeat(20)} ${'word '.repeat(200)}`;
    const excerpt = buildResponseExcerpt(long);
    expect(excerpt).not.toBeNull();
    expect(excerpt!.length).toBeLessThanOrEqual(MAX_RESPONSE_EXCERPT_LENGTH);
    expect(excerpt!.endsWith('…')).toBe(true);

    const secretAtEnd = `${'payload '.repeat(40)} password=hunter2`;
    const capped = buildResponseExcerpt(secretAtEnd);
    expect(capped).not.toContain('hunter2');
    expect(capped!.length).toBeLessThanOrEqual(MAX_RESPONSE_EXCERPT_LENGTH);
  });

  it('parses a redacted, capped excerpt from the stored response_body only', () => {
    const parsed = parseDeliveryRow(
      row({ response_body: '  {"ok":true,"access_token":"tok-secret-value"}  ' }),
    );
    expect(parsed?.responseExcerpt).toBe('{"ok":true,"access_token":[redacted]}');
    expect(parsed).not.toHaveProperty('response_body');
    expect(JSON.stringify(parsed)).not.toContain('tok-secret-value');

    const long = parseDeliveryRow(row({ response_body: 'x '.repeat(400) }));
    expect(long?.responseExcerpt!.length).toBeLessThanOrEqual(MAX_RESPONSE_EXCERPT_LENGTH);

    expect(parseDeliveryRow(row({ response_body: null }))).not.toHaveProperty('responseExcerpt');
    expect(parseDeliveryRow(row({ response_body: '   ' }))).not.toHaveProperty('responseExcerpt');
    expect(parseDeliveryRow(row({ response_body: { raw: 'nope' } }))).not.toHaveProperty(
      'responseExcerpt',
    );
  });
});


describe('webhook delivery CSV export helper', () => {
  const parsed = (overrides: Record<string, unknown> = {}) => parseDeliveryRow(row(overrides))!;

  it('builds a filter-preserving export href without page or unsupported params', () => {
    expect(deliveriesExportHref('demo', ALL_DELIVERY_FILTERS)).toBe(
      '/api/demo/admin/webhooks/deliveries/export',
    );
    expect(
      deliveriesExportHref('demo', {
        webhookId: WH,
        onlyDeleted: false,
        outcome: 'failed',
        eventType: 'case.approved',
        from: '2026-12-01',
        to: '2026-12-18',
      }),
    ).toBe(
      `/api/demo/admin/webhooks/deliveries/export?webhook=${WH}&result=failed&event=case.approved&from=2026-12-01&to=2026-12-18`,
    );
    expect(
      deliveriesExportHref('demo', {
        webhookId: null,
        onlyDeleted: true,
        outcome: 'all',
        eventType: null,
        from: 'bad',
        to: '2026-12-18',
      }),
    ).toBe('/api/demo/admin/webhooks/deliveries/export?webhook=__deleted__&to=2026-12-18');
    expect(deliveriesExportHref('tenant/a', ALL_DELIVERY_FILTERS)).toBe(
      '/api/tenant%2Fa/admin/webhooks/deliveries/export',
    );
  });

  it('documents the export row cap as 5000', () => {
    expect(MAX_DELIVERY_EXPORT_ROWS).toBe(5000);
  });

  it('writes a header and one row per delivery with displayed metadata only', () => {
    const csv = buildDeliveriesCsv(
      [
        parsed({
          response_body: '{"ok":true,"note":"accepted"}',
          completed_at: '2026-12-18T01:00:01.500Z',
        }),
      ],
      [{ id: WH, description: 'Slack notifications' }],
    );
    const lines = csv.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'attempted_at,completed_at,event_type,webhook_id,webhook_name,result,succeeded,http_status,duration_ms,response_excerpt',
    );
    expect(lines[1]).toBe(
      '2026-12-18T01:00:00.000Z,2026-12-18T01:00:01.500Z,case.approved,' +
        `${WH},Slack notifications,Delivered (200),true,200,1500,"{""ok"":true,""note"":""accepted""}"`,
    );
  });

  it('labels deleted or unnamed webhooks without exporting webhook URLs', () => {
    const csv = buildDeliveriesCsv(
      [parsed(), parsed({ id: '55555555-5555-4555-8555-555555555555', webhook_id: '66666666-6666-4666-8666-666666666666' })],
      [{ id: WH, description: '', url: 'https://hooks.example.org/hook?token=supersecret' }],
    );
    expect(csv).not.toContain('supersecret');
    expect(csv).not.toContain('hooks.example.org');
    expect(csv.split('\n')[1]).toContain(`,${WH},,Delivered (200)`);
    expect(csv.split('\n')[2]).toContain('Deleted webhook');
  });

  it('never exports request bodies, secrets or extra fields', () => {
    const withExtras = {
      ...parsed({ response_body: 'password=hunter2 Authorization: Bearer abc.def' }),
      request_body: '{"secret":"request-secret"}',
      secret: 'signing-secret',
      url: 'https://example.org/?token=tok',
    } as never;
    const csv = buildDeliveriesCsv([withExtras]);
    expect(csv).not.toContain('request-secret');
    expect(csv).not.toContain('signing-secret');
    expect(csv).not.toContain('hunter2');
    expect(csv).not.toContain('abc.def');
    expect(csv).not.toContain('token=tok');
    expect(csv).toContain('[redacted]');
  });

  it('neutralises spreadsheet formula injection in every cell', () => {
    const csv = buildDeliveriesCsv(
      [
        parsed({ event_type: '=cmd|calc!A1' }),
        parsed({ id: ID2, event_type: '+1+1' }),
        parsed({ id: '55555555-5555-4555-8555-555555555555', event_type: '-2-2' }),
        parsed({ id: '66666666-6666-4666-8666-666666666666', event_type: '@SUM(A1)' }),
        parsed({ id: '77777777-7777-4777-8777-777777777777', event_type: '\tTabbedEvent' }),
        parsed({ id: '88888888-8888-4888-8888-888888888888', event_type: '\rCrevent' }),
        parsed({ id: '99999999-9999-4999-8999-999999999999', event_type: '\nLfevent' }),
        parsed({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', event_type: 'plain' }),
      ],
      [
        { id: WH, description: '=HYPERLINK("http://evil","x")' },
        { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', description: '\tleading-tab' },
        { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', description: '\rleading-cr' },
        { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', description: '\nleading-lf' },
      ],
    );
    const dataLines = csv.trimEnd().split('\n');
    // = + - @ are neutralised in event_type cells (leading whitespace is trimmed by parseDeliveryRow).
    expect(dataLines[1]).toContain("'=cmd|calc!A1");
    expect(dataLines[1]).toContain(`'=HYPERLINK(`);
    expect(dataLines[2]).toContain("'+1+1");
    expect(dataLines[3]).toContain("'-2-2");
    expect(dataLines[4]).toContain("'@SUM(A1)");
    for (const line of dataLines.slice(1)) {
      expect(line).not.toMatch(/(^|,)[=+@]/);
    }
    // Tab/CR/LF leading characters on untrimmed cells are also neutralised.
    const tabCsv = buildDeliveriesCsv(
      [parsed({ event_type: 'plain' })],
      [{ id: WH, description: '\tleading-tab' }],
    );
    expect(tabCsv).toContain("'\tleading-tab");
    const crCsv = buildDeliveriesCsv(
      [parsed({ event_type: 'plain' })],
      [{ id: WH, description: '\rleading-cr' }],
    );
    expect(crCsv).toContain("'\rleading-cr");
    const lfCsv = buildDeliveriesCsv(
      [parsed({ event_type: 'plain' })],
      [{ id: WH, description: '\nleading-lf' }],
    );
    expect(lfCsv).toContain("'\nleading-lf");
  });

  it('quotes commas, quotes, CR and LF correctly and handles empty input', () => {
    const csv = buildDeliveriesCsv(
      [parsed({ event_type: 'case,with"quotes' })],
      [{ id: WH, description: 'line1\r\nline2' }],
    );
    const lines = csv.trimEnd().split('\n');
    expect(lines[1]).toContain('"case,with""quotes"');
    expect(csv).toContain('"line1\r\nline2"');
    expect(buildDeliveriesCsv([], [])).toBe(
      'attempted_at,completed_at,event_type,webhook_id,webhook_name,result,succeeded,http_status,duration_ms,response_excerpt\n',
    );
  });

  it('handles missing completion/status as blank cells and failed/no-response outcomes', () => {
    const csv = buildDeliveriesCsv([
      parsed({ status_code: null, succeeded: false, completed_at: null }),
    ]);
    const cells = csv.trimEnd().split('\n')[1].split(',');
    expect(cells[1]).toBe('');
    expect(cells[5]).toBe('No response');
    expect(cells[6]).toBe('false');
    expect(cells[7]).toBe('');
    expect(cells[8]).toBe('');
  });
});
