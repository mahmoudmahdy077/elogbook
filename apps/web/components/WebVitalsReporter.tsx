'use client';

import { useReportWebVitals } from 'next/web-vitals';
import { categorizePage, isWebVitalName } from '@/lib/perf/web-vitals';

/**
 * Reports coarse, anonymous real-user Web Vitals to /api/metrics/vitals so
 * the E5 p75 budgets can be measured from traffic. Only allowlisted metric
 * names are sent; the URL is reduced to a coarse category in the browser and
 * again server-side, so no tenant slug, case id or patient identifier leaves
 * the page.
 */
export default function WebVitalsReporter() {
  useReportWebVitals((metric) => {
    if (!isWebVitalName(metric.name)) return;
    if (typeof metric.value !== 'number' || !Number.isFinite(metric.value)) return;

    const payload = JSON.stringify({
      name: metric.name,
      value: metric.value,
      category: categorizePage(window.location.pathname),
    });

    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon('/api/metrics/vitals', blob);
      return;
    }

    if (typeof fetch === 'function') {
      void fetch('/api/metrics/vitals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  });

  return null;
}
