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
  tenantId: string | null;
}

export interface PlatformAnnouncementTenantOption {
  id: string;
  name: string;
  slug: string;
}

interface SavedAnnouncementPayload {
  id: string;
  title: string;
  body: string;
  severity: AnnouncementSeverity;
  active: boolean;
  revision: number;
  startsAt?: string | null;
  expiresAt?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
  tenantId?: string | null;
  tenant_id?: string | null;
}

const EMPTY_FORM = {
  id: null as string | null,
  title: '',
  body: '',
  severity: 'info' as AnnouncementSeverity,
  expiresInput: '',
  tenantId: null as string | null,
};

export default function PlatformAnnouncementsPanel({
  initialAnnouncements,
  tenants = [],
}: {
  initialAnnouncements: PlatformAnnouncementItem[];
  tenants?: PlatformAnnouncementTenantOption[];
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
        announcement?: SavedAnnouncementPayload;
      };
      if (!res.ok || !data.announcement) {
        setResult({ ok: false, text: data.error ?? 'Could not save announcement.' });
        return false;
      }
      const raw = data.announcement;
      const saved: PlatformAnnouncementItem = {
        id: raw.id,
        title: raw.title,
        body: raw.body,
        severity: raw.severity,
        active: raw.active,
        startsAt: raw.startsAt ?? raw.starts_at ?? null,
        expiresAt: raw.expiresAt ?? raw.expires_at ?? null,
        revision: raw.revision,
        tenantId: raw.tenantId ?? raw.tenant_id ?? null,
      };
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
      tenant_id: form.tenantId,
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
      tenant_id: item.tenantId,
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
      tenantId: item.tenantId,
    });
  };

  const tenantLabel = (tenantId: string | null): string => {
    if (!tenantId) return 'All tenants';
    const match = tenants.find((t) => t.id === tenantId);
    return match ? `${match.name} (${match.slug})` : 'Specific tenant';
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-web-announcements-title">
      <div className="pf-panel-head">
        <h2 id="pf-web-announcements-title">Web announcements</h2>
        <p>
          Banners shown at the top of web pages until deactivated or expired, either to all tenants
          or only one institution. Every change is recorded in the platform audit trail.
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
          <label htmlFor="pf-announcement-tenant">Target</label>
          <select
            id="pf-announcement-tenant"
            value={form.tenantId ?? ''}
            onChange={(e) => setForm({ ...form, tenantId: e.target.value || null })}
            className="pf-select"
          >
            <option value="">All tenants</option>
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>
                {tenant.name} ({tenant.slug})
              </option>
            ))}
          </select>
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
                {` · Target: ${tenantLabel(item.tenantId)}`}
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
