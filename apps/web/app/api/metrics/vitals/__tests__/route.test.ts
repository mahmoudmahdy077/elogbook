import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST } from '../route';

function request(body: unknown, opts: { raw?: string } = {}) {
  return new Request('http://localhost/api/metrics/vitals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: opts.raw ?? JSON.stringify(body),
  }) as unknown as Parameters<typeof POST>[0];
}

describe('POST /api/metrics/vitals', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});

  beforeEach(() => info.mockClear());
  afterEach(() => info.mockRestore());

  it('accepts a valid sample, recomputes rating and logs only allowlisted fields', async () => {
    const res = await POST(request({
      name: 'CLS',
      value: 0.3,
      rating: 'good',
      category: 'authenticated',
      pathname: '/demo/cases/patient-123',
    }));
    expect(res.status).toBe(204);
    expect(info).toHaveBeenCalledTimes(1);
    const logged = String(info.mock.calls[0][1]);
    expect(JSON.parse(logged)).toMatchObject({ name: 'CLS', value: 0.3, rating: 'poor', category: 'authenticated' });
    expect(logged).not.toContain('patient-123');
  });

  it('rejects invalid JSON', async () => {
    const res = await POST(request(null, { raw: '{not-json' }));
    expect(res.status).toBe(400);
    expect(info).not.toHaveBeenCalled();
  });

  it('rejects unknown metric names and bad categories', async () => {
    expect((await POST(request({ name: 'FID', value: 10, category: 'public' }))).status).toBe(400);
    expect((await POST(request({ name: 'LCP', value: 10, category: 'tenant-abc' }))).status).toBe(400);
    expect(info).not.toHaveBeenCalled();
  });

  it('rejects oversized bodies before parsing', async () => {
    const big = JSON.stringify({ name: 'LCP', value: 10, category: 'public', pad: 'x'.repeat(3000) });
    const res = await POST(request(null, { raw: big }));
    expect(res.status).toBe(413);
    expect(info).not.toHaveBeenCalled();
  });

  it('rejects out-of-range values', async () => {
    expect((await POST(request({ name: 'LCP', value: -5, category: 'public' }))).status).toBe(400);
    expect((await POST(request({ name: 'LCP', value: 5_000_000, category: 'public' }))).status).toBe(400);
    expect(info).not.toHaveBeenCalled();
  });
});
