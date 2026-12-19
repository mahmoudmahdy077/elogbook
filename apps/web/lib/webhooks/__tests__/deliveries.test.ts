import { describe, it, expect } from 'vitest';
import {
  ALL_DELIVERY_FILTERS,
  buildResponseExcerpt,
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
