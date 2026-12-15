'use client';

import { useState } from 'react';
import type { AnnouncementSeverity } from '@/lib/announcements/web-announcements';

export interface PlatformAnnouncementItem {
  id: string;
  title: string;
  body: string;
  severity: AnnouncementSeverity;
  active: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  revision: number;
}

const EMPTY_FORM = {
  id: null as string | null,
  title: '',
  body: '',
  severity: 'info' as AnnouncementSeverity,
  expiresInput: '',
};

export default function PlatformAnnouncementsPanel({
  initialAnnouncements,
}: {
  initialAnnouncements: PlatformAnnouncementItem[];
}) {
  const [items, setItems] = useState<PlatformAnnouncementItem[]>(initialAnnouncements);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (payload: Record<string, unknown>): Promise<boolean> => {
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch('/api/platform/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        announcement?: PlatformAnnouncementItem & { starts_at?: string; expires_at?: string };
      };
      if (!res.ok || !data.announcement) {
        setResult({ ok: false, text: data.error ?? 'Could not save announcement.' });
        return false;
      }
      const saved = data.announcement;
      setItems((prev) => {
        const rest = prev.filter((item) => item.id !== saved.id);
        return [saved, ...rest];
      });
      setResult({ ok: true, text: saved.active ? 'Announcement saved and active.' : 'Announcement saved as inactive.' });
      return true;
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was saved.' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    let expiresAt: string | null = null;
    if (form.expiresInput) {
      const parsed = new Date(form.expiresInput);
      if (!Number.isFinite(parsed.getTime())) {
        setResult({ ok: false, text: 'Enter a valid expiry date and time, or leave it empty.' });
        return;
      }
      expiresAt = parsed.toISOString();
    }
    const ok = await submit({
      id: form.id,
      title: form.title,
      body: form.body,
      severity: form.severity,
      active: true,
      expires_at: expiresAt,
    });
    if (ok) setForm(EMPTY_FORM);
  };

  const toggle = async (item: PlatformAnnouncementItem) => {
    await submit({
      id: item.id,
      title: item.title,
      body: item.body,
      severity: item.severity,
      active: !item.active,
      starts_at: item.startsAt,
      expires_at: item.active ? item.expiresAt : null,
    });
  };

  const edit = (item: PlatformAnnouncementItem) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const d = item.expiresAt ? new Date(item.expiresAt) : null;
    setForm({
      id: item.id,
      title: item.title,
      body: item.body,
      severity: item.severity,
      expiresInput:
        d && Number.isFinite(d.getTime())
          ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
          : '',
    });
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-web-announcements-title">
      <div className="pf-panel-head">
        <h2 id="pf-web-announcements-title">Web announcements, all tenants</h2>
        <p>
          Banners shown at the top of every web page until deactivated or expired. Every change is
          recorded in the platform audit trail.
        </p>
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">{form.id ? 'Edit announcement' : 'New announcement'}</h3>
        <div className="pf-field">
          <label htmlFor="pf-announcement-title">Title</label>
          <input
            id="pf-announcement-title"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value.slice(0, 120) })}
            className="pf-input"
          />
        </div>
        <div className="pf-field">
          <label htmlFor="pf-announcement-body">Message</label>
          <textarea
            id="pf-announcement-body"
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value.slice(0, 1000) })}
            rows={3}
            className="pf-textarea"
          />
        </div>
        <div className="pf-field">
          <label htmlFor="pf-announcement-severity">Severity</label>
          <select
            id="pf-announcement-severity"
            value={form.severity}
            onChange={(e) => setForm({ ...form, severity: e.target.value as AnnouncementSeverity })}
            className="pf-select"
          >
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>
        </div>
        <div className="pf-field">
          <label htmlFor="pf-announcement-expiry">Expires (optional, local time)</label>
          <input
            id="pf-announcement-expiry"
            type="datetime-local"
            value={form.expiresInput}
            onChange={(e) => setForm({ ...form, expiresInput: e.target.value })}
            className="pf-input"
          />
        </div>
      </div>

      <div className="pf-savebar">
        <button
          type="button"
          onClick={save}
          disabled={saving || !form.title.trim() || !form.body.trim()}
          className="pf-btn pf-btn--primary"
        >
          {saving ? 'Saving…' : form.id ? 'Save changes' : 'Publish announcement'}
        </button>
        {form.id && (
          <button type="button" onClick={() => setForm(EMPTY_FORM)} className="pf-btn">
            Cancel edit
          </button>
        )}
        {result && (
          <p role="status" className={`pf-note ${result.ok ? 'pf-note--success' : 'pf-note--error'}`}>
            {result.text}
          </p>
        )}
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">Announcements</h3>
        {items.length === 0 ? (
          <p className="pf-group__note">No announcements yet.</p>
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong> [{item.severity}] {item.active ? 'active' : 'inactive'}
                {item.expiresAt ? ` · expires ${item.expiresAt}` : ''}
                <div>{item.body}</div>
                <button type="button" onClick={() => edit(item)} className="pf-btn">
                  Edit
                </button>{' '}
                <button type="button" onClick={() => toggle(item)} disabled={saving} className="pf-btn">
                  {item.active ? 'Deactivate' : 'Reactivate'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
