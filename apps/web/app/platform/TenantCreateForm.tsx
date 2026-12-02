'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export default function TenantCreateForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [type, setType] = useState<'institution' | 'individual'>('institution');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/platform/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, slug, tenant_type: type }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        tenant?: { slug: string };
      };
      if (!res.ok) {
        setError(payload.error ?? 'Could not create the tenant.');
        return;
      }
      setCreated(payload.tenant?.slug ?? slug);
      setName('');
      setSlug('');
      router.refresh();
    } catch {
      setError('Network error. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="ap-panel" aria-labelledby="ap-create-tenant-title">
      <div className="ap-panel-head">
        <h2 id="ap-create-tenant-title">Create a tenant</h2>
        <p>
          Creates an empty programme. Invite its first administrator from the tenant&apos;s
          Invites page. Directors are promoted after MFA enrolment.
        </p>
      </div>
      <form onSubmit={submit} className="ap-form-grid ap-form-grid--tenant">
        <div className="ap-field">
          <label htmlFor="tenant-name" className="ap-label">Name</label>
          <input
            id="tenant-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder="St. Mary's Surgery"
            className="ap-input"
          />
        </div>
        <div className="ap-field">
          <label htmlFor="tenant-slug" className="ap-label">Slug</label>
          <input
            id="tenant-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
            required
            placeholder="st-marys"
            className="ap-input ap-input--mono"
          />
        </div>
        <div className="ap-field">
          <label htmlFor="tenant-type" className="ap-label">Type</label>
          <select
            id="tenant-type"
            value={type}
            onChange={(e) => setType(e.target.value as 'institution' | 'individual')}
            className="ap-select"
          >
            <option value="institution">Institution</option>
            <option value="individual">Individual</option>
          </select>
        </div>
        <div className="ap-form-actions">
          <button
            type="submit"
            disabled={saving}
            className="ap-btn ap-btn--primary"
          >
            {saving ? 'Creating…' : 'Create tenant'}
          </button>
        </div>
      </form>
      {error ? <p role="alert" className="ap-notice ap-notice--error">{error}</p> : null}
      {created ? (
        <p role="status" className="ap-notice ap-notice--success">
          Created <code className="ap-code">{created}</code>. Open{' '}
          <a className="ap-inline-link" href={`/${created}/invites`}>/{created}/invites</a> to invite its first admin.
        </p>
      ) : null}
    </section>
  );
}
