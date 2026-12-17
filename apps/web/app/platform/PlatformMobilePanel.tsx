'use client';

import { useState } from 'react';
import type { PlatformMobileConfig } from '@elogbook/shared';

export default function PlatformMobilePanel({
  initialConfig,
}: {
  initialConfig: PlatformMobileConfig | null;
}) {
  const [maintenance, setMaintenance] = useState(initialConfig?.maintenance_mode ?? false);
  const [message, setMessage] = useState(initialConfig?.maintenance_message ?? '');
  const [minVersion, setMinVersion] = useState(initialConfig?.min_app_version ?? '');
  const [forceUpdate, setForceUpdate] = useState(initialConfig?.force_update ?? false);
  const [updateUrl, setUpdateUrl] = useState(initialConfig?.update_url ?? '');
  const [annTitle, setAnnTitle] = useState(initialConfig?.announcement?.title ?? '');
  const [annBody, setAnnBody] = useState(initialConfig?.announcement?.body ?? '');
  const [annSeverity, setAnnSeverity] = useState<'info' | 'warning' | 'critical'>(
    initialConfig?.announcement?.severity ?? 'info',
  );
  const [annExpiry, setAnnExpiry] = useState(
    initialConfig?.announcement?.expires_at
      ? new Date(initialConfig.announcement.expires_at).toISOString().slice(0, 10)
      : '',
  );
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch('/api/platform/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maintenance_mode: maintenance,
          maintenance_message: message.trim() || null,
          min_app_version: minVersion.trim() || null,
          force_update: forceUpdate,
          update_url: updateUrl.trim() || null,
          announcement:
            annTitle.trim() && annBody.trim()
              ? {
                  title: annTitle.trim(),
                  body: annBody.trim(),
                  severity: annSeverity,
                  expires_at: annExpiry
                    ? new Date(`${annExpiry}T23:59:59.000Z`).toISOString()
                    : null,
                }
              : null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      setResult(
        res.ok
          ? { ok: true, text: 'Global mobile settings saved. Every tenant app applies them.' }
          : { ok: false, text: data.error ?? 'Could not save.' },
      );
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was saved.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-mobile-title">
      <div className="pf-panel-head">
        <h2 id="pf-mobile-title">Mobile policy, all tenants</h2>
        <p>
          Global floor for every tenant: maintenance applies everywhere, and a higher minimum version
          wins over the tenant setting. Tenant announcements take precedence over the global one.
          Every save is recorded in the platform audit log with who changed it and the before/after state.
        </p>
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">Maintenance</h3>
        <p className="pf-group__note">Applies to every tenant app until it is turned off.</p>
        <label className="pf-switch-row">
          <input
            type="checkbox"
            checked={maintenance}
            onChange={(e) => setMaintenance(e.target.checked)}
            className="pf-check"
          />
          Global maintenance mode
        </label>
        <div className="pf-field">
          <label htmlFor="pf-maintenance-message">Maintenance message</label>
          <textarea
            id="pf-maintenance-message"
            value={message}
            onChange={(e) => setMessage(e.target.value.slice(0, 500))}
            rows={2}
            placeholder="The app is undergoing scheduled maintenance. Please try again shortly."
            className="pf-textarea"
          />
        </div>
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">Version floor</h3>
        <div className="pf-grid-2">
          <div className="pf-field">
            <label htmlFor="pf-min-version">Minimum app version</label>
            <input
              id="pf-min-version"
              value={minVersion}
              onChange={(e) => setMinVersion(e.target.value)}
              placeholder="1.0.0"
              className="pf-input"
            />
          </div>
          <div className="pf-field">
            <label htmlFor="pf-update-url">Update link</label>
            <input
              id="pf-update-url"
              value={updateUrl}
              onChange={(e) => setUpdateUrl(e.target.value)}
              placeholder="https://apps.apple.com/app/id000000000"
              className="pf-input"
            />
          </div>
        </div>
        <label className="pf-switch-row">
          <input
            type="checkbox"
            checked={forceUpdate}
            onChange={(e) => setForceUpdate(e.target.checked)}
            className="pf-check"
          />
          Force update below the minimum
        </label>
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">Announcement</h3>
        <p className="pf-group__note">
          Shown in every tenant app while it has a title and a message, until it expires.
        </p>
        <div className="pf-field">
          <label htmlFor="pf-ann-title">Announcement title</label>
          <input
            id="pf-ann-title"
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value.slice(0, 120))}
            placeholder="Title"
            className="pf-input"
          />
        </div>
        <div className="pf-field" style={{ marginTop: 'var(--pf-space-sm)' }}>
          <label htmlFor="pf-ann-body">Announcement message</label>
          <textarea
            id="pf-ann-body"
            value={annBody}
            onChange={(e) => setAnnBody(e.target.value.slice(0, 1000))}
            rows={2}
            placeholder="Message"
            className="pf-textarea"
          />
        </div>
        <div className="pf-grid-2" style={{ marginTop: 'var(--pf-space-sm)' }}>
          <div className="pf-field">
            <label htmlFor="pf-ann-severity">Severity</label>
            <select
              id="pf-ann-severity"
              value={annSeverity}
              onChange={(e) => setAnnSeverity(e.target.value as 'info' | 'warning' | 'critical')}
              className="pf-select"
            >
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </select>
          </div>
          <div className="pf-field">
            <label htmlFor="pf-ann-expiry">Expires</label>
            <input
              id="pf-ann-expiry"
              type="date"
              value={annExpiry}
              onChange={(e) => setAnnExpiry(e.target.value)}
              className="pf-input"
            />
          </div>
        </div>
      </div>

      <div className="pf-savebar">
        <button type="button" onClick={save} disabled={saving} className="pf-btn pf-btn--primary">
          {saving ? 'Saving…' : 'Save global settings'}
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
