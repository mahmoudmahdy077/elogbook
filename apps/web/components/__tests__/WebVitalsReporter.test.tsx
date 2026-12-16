import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';

const hoisted = vi.hoisted(() => ({ callback: null as null | ((metric: { name: string; value: number }) => void) }));

vi.mock('next/web-vitals', () => ({
  useReportWebVitals: (cb: (metric: { name: string; value: number }) => void) => {
    hoisted.callback = cb;
  },
}));

import WebVitalsReporter from '@/components/WebVitalsReporter';

describe('WebVitalsReporter', () => {
  const sendBeacon = vi.fn(() => true);

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.callback = null;
    Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
    window.history.replaceState({}, '', '/demo/cases/patient-123?tab=labs');
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('sends only name, value and coarse category via sendBeacon', () => {
    render(<WebVitalsReporter />);
    expect(hoisted.callback).toBeTruthy();
    hoisted.callback!({ name: 'LCP', value: 2400 });

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, blob] = sendBeacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe('/api/metrics/vitals');
    return blob.text().then((text) => {
      expect(JSON.parse(text)).toEqual({ name: 'LCP', value: 2400, category: 'authenticated' });
      expect(text).not.toContain('patient-123');
      expect(text).not.toContain('demo/cases');
    });
  });

  it('ignores metrics outside the allowlist', () => {
    render(<WebVitalsReporter />);
    hoisted.callback!({ name: 'FID', value: 12 });
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});
