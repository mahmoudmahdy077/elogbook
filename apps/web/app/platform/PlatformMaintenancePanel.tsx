'use client';

import { useState } from 'react';
import type { WebMaintenanceMode } from '@/lib/maintenance/web-maintenance';

export interface PlatformMaintenanceConfig {
  mode: WebMaintenanceMode;
  message: string | null;
  expiresAt: string | null;
  revision: number;
}

const MODE_LABELS: Record<WebMaintenanceMode, string> = {
  off: 'Off — normal operation',
  read_only: 'Read-only — browsing works, changes are blocked',
  full: 'Full maintenance — all web traffic blocked',
};

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function PlatformMaintenancePanel({
  initialConfig,
}: {
  initialConfig: PlatformMaintenanceConfig | null;
}) {
  const [mode, setMode] = useState<WebMaintenanceMode>(initialConfig?.mode ?? 'off');
  const [message, setMessage] = useState(initialConfig?.message ?? '');
  const [expiresInput, setExpiresInput] = useState(toLocalInput(initialConfig?.expiresAt ?? null));
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    if (mode !== 'off' && !confirmed) {
      setResult({ ok: false, text: 'Tick the confirmation box before enabling maintenance.' });
      return;
    }

    let expiresAt: string | null = null;
    if (mode !== 'off' && expiresInput) {
      const parsed = new Date(expiresInput);
      if (!Number.isFinite(parsed.getTime())) {
        setResult({ ok: false, text: 'Enter a valid expiry date and time, or leave it empty.' });
        return;
      }
      expiresAt = parsed.toISOString();
    }

    setSaving(true);
    setResult(null);
    try {
      const res = await fetch('/api/platform/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          message: mode === 'off' ? null : message.trim() || null,
          expires_at: mode === 'off' ? null : expiresAt,
        }),
      });
      const data = (await res.json()) as { error?: string; config?: PlatformMaintenanceConfig };
      if (res.ok) {
        setConfirmed(false);
        setResult({
          ok: true,
          text:
            mode === 'off'
              ? 'Web maintenance is off. Normal traffic is allowed again.'
              : `Web maintenance saved (${MODE_LABELS[mode].split(' —')[0]}). Every tenant web request is now checked against it.`,
        });
      } else {
        setResult({ ok: false, text: data.error ?? 'Could not save.' });
      }
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was saved.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-web-maintenance-title">
      <div className="pf-panel-head">
        <h2 id="pf-web-maintenance-title">Web app maintenance, all tenants</h2>
        <p>
          Applies to the web app and its API routes for every tenant. Health probes and this platform
          console stay reachable so you can turn it off. Mobile maintenance is separate, below.
        </p>
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">Mode</h3>
        <p className="pf-group__note">
          Off restores normal service. Read-only allows browsing (GET) and blocks state-changing API
          requests with a JSON error. Full maintenance blocks all normal pages and APIs with a
          maintenance page or 503 JSON response. An optional expiry turns the mode off automatically.
        </p>
        <div className="pf-field">
          <label htmlFor="pf-web-maintenance-mode">Web maintenance mode</label>
          <select
            id="pf-web-maintenance-mode"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as WebMaintenanceMode);
              setConfirmed(false);
            }}
            className="pf-select"
          >
            {(Object.keys(MODE_LABELS) as WebMaintenanceMode[]).map((key) => (
              <option key={key} value={key}>
                {MODE_LABELS[key]}
              </option>
            ))}
          </select>
        </div>
        <div className="pf-field">
          <label htmlFor="pf-web-maintenance-message">Message shown to users</label>
          <textarea
            id="pf-web-maintenance-message"
            value={message}
            onChange={(e) => setMessage(e.target.value.slice(0, 500))}
            rows={2}
            placeholder="The service is undergoing scheduled maintenance. Please try again shortly."
            className="pf-textarea"
          />
        </div>
        <div className="pf-field">
          <label htmlFor="pf-web-maintenance-expiry">Expires (optional, local time)</label>
          <input
            id="pf-web-maintenance-expiry"
            type="datetime-local"
            value={expiresInput}
            onChange={(e) => setExpiresInput(e.target.value)}
            className="pf-input"
            disabled={mode === 'off'}
          />
        </div>
        {mode !== 'off' && (
          <label className="pf-switch-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="pf-check"
            />
            I confirm this takes effect immediately for every tenant on the web app.
          </label>
        )}
      </div>

      <div className="pf-savebar">
        <button
          type="button"
          onClick={save}
          disabled={saving || (mode !== 'off' && !confirmed)}
          className="pf-btn pf-btn--primary"
        >
          {saving ? 'Saving…' : 'Save web maintenance'}
        </button>
        {result && (
          <p
            role="status"
            className={`pf-note ${result.ok ? 'pf-note--success' : 'pf-note--error'}`}
          >
            {result.text}
          </p>
        )}
      </div>
    </section>
  );
}
