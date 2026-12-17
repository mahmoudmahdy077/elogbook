'use client';

import { useState } from 'react';
import { normalizeInstitutionName } from '@/lib/tenant/general-settings';

export default function InstitutionSettingsPanel({
  tenantSlug,
  initialName,
}: {
  tenantSlug: string;
  initialName: string;
}) {
  const [name, setName] = useState(initialName);
  const [savedName, setSavedName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async () => {
    const checked = normalizeInstitutionName(name);
    if (!checked.ok) {
      setResult({ ok: false, text: checked.error });
      return;
    }
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch(`/api/${encodeURIComponent(tenantSlug)}/admin/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: checked.value }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        unchanged?: boolean;
        settings?: { name?: string };
      };
      if (!res.ok || !data.settings?.name) {
        setResult({ ok: false, text: data.error ?? 'Could not save institution settings.' });
        return;
      }
      setSavedName(data.settings.name);
      setName(data.settings.name);
      setResult({
        ok: true,
        text: data.unchanged
          ? 'No changes to save.'
          : 'Institution name saved. The change is in the audit trail.',
      });
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was saved.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="institution-settings-title" className="max-w-xl">
      <h2 id="institution-settings-title" className="mb-1 text-lg font-semibold">
        Institution profile
      </h2>
      <p className="mb-4 text-sm text-text-secondary">
        The display name shown across the logbook for your institution. Changes are recorded in
        the audit trail.
      </p>

      <label htmlFor="institution-name" className="mb-1 block text-sm font-medium">
        Institution name
      </label>
      <input
        id="institution-name"
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={120}
        className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
        disabled={saving}
      />
      <p className="mt-1 text-xs text-text-muted">Current saved name: {savedName}</p>

      <dl className="mt-6 grid gap-1 text-sm">
        <dt className="font-medium">Workspace URL slug</dt>
        <dd className="font-mono text-text-secondary">{tenantSlug}</dd>
      </dl>
      <p className="mt-1 text-xs text-text-muted">
        The slug is fixed because links and sign-in addresses use it.
      </p>

      <div className="mt-5 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        {result ? (
          <p
            role={result.ok ? 'status' : 'alert'}
            className={result.ok ? 'text-sm text-text-secondary' : 'text-sm text-red-600'}
          >
            {result.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}
