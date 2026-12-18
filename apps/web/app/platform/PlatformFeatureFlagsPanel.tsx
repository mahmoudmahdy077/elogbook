'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PlatformFeatureFlagItem } from '@/lib/platform/web-feature-flags';

/**
 * Platform-wide web module switches. Disabling a module hides it for every
 * tenant (including tenants whose admin left it enabled); every change is
 * written to the platform audit trail with the optional reason.
 */
export default function PlatformFeatureFlagsPanel({
  initialFlags,
}: {
  initialFlags: PlatformFeatureFlagItem[];
}) {
  const router = useRouter();
  const [flags, setFlags] = useState<PlatformFeatureFlagItem[]>(initialFlags);
  const [reason, setReason] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function toggle(flag: PlatformFeatureFlagItem) {
    setResult(null);
    setBusyKey(flag.key);
    try {
      const res = await fetch('/api/platform/feature-flags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          module_key: flag.key,
          enabled: !flag.enabled,
          reason,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setResult({ ok: false, text: payload.error ?? `Request failed (${res.status})` });
        return;
      }
      setFlags((prev) =>
        prev.map((f) => (f.key === flag.key ? { ...f, enabled: !flag.enabled } : f)),
      );
      setResult({
        ok: true,
        text: `${flag.label} ${flag.enabled ? 'disabled' : 'enabled'} for all tenants. Recorded in the platform audit trail.`,
      });
      router.refresh();
    } catch {
      setResult({ ok: false, text: 'Network error. The module switch was not changed.' });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="pf-sheet" aria-labelledby="pf-flags-title">
      <div className="pf-panel-head">
        <h2 id="pf-flags-title">Web module switches</h2>
        <p>
          Installation-wide switches for optional web modules. Disabling a module hides it for
          every tenant, even where a tenant admin left it on. Each change is recorded in the
          platform audit trail.
        </p>
      </div>

      <div className="pf-field">
        <label htmlFor="pf-flags-reason">Reason (optional, saved with the change)</label>
        <input
          id="pf-flags-reason"
          type="text"
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. incident 42, temporary disable"
        />
      </div>

      {result && (
        <p className={`pf-notice ${result.ok ? 'pf-notice--success' : 'pf-notice--error'}`} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      )}

      <div className="pf-table-wrap">
        <table className="pf-table">
          <caption className="sr-only">Platform-wide web module switches</caption>
          <thead>
            <tr>
              <th scope="col">Module</th>
              <th scope="col">Status</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {flags.map((flag) => (
              <tr key={flag.key}>
                <td data-label="Module">
                  <span className="pf-name">{flag.label}</span>
                  <div className="pf-muted">{flag.description}</div>
                </td>
                <td data-label="Status" className={flag.enabled ? 'text-fg-success' : 'text-fg-danger'}>
                  {flag.enabled ? 'Enabled' : 'Disabled'}
                </td>
                <td data-label="Action">
                  <button
                    type="button"
                    className="pf-btn"
                    disabled={busyKey !== null}
                    onClick={() => toggle(flag)}
                  >
                    {busyKey === flag.key
                      ? 'Saving…'
                      : flag.enabled
                        ? `Disable ${flag.label}`
                        : `Enable ${flag.label}`}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
