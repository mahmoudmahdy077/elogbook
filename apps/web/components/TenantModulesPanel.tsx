'use client';

import { useState } from 'react';
import { TENANT_MODULES, type TenantModuleMap } from '@/lib/tenant/modules';

export default function TenantModulesPanel({
  tenantSlug,
  initialModules,
}: {
  tenantSlug: string;
  initialModules: TenantModuleMap;
}) {
  const [modules, setModules] = useState<TenantModuleMap>(initialModules);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggle(key: keyof TenantModuleMap, value: boolean) {
    setModules((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
    setError(null);
  }

  async function handleSave() {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch(`/api/${tenantSlug}/admin/modules`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modules }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'Could not save module settings.');
        return;
      }
      if (data.modules) setModules(data.modules as TenantModuleMap);
      setMessage(data.unchanged ? 'No changes to save.' : 'Module settings saved.');
    } catch {
      setError('Could not save module settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-heading font-semibold">Web modules</h2>
        <p className="text-sm text-text-muted mt-1">
          Choose which optional modules appear in the navigation for this institution. Turning a
          module off hides it and redirects direct links back to the dashboard.
        </p>
      </div>

      <div className="space-y-2">
        {TENANT_MODULES.map((module) => (
          <label
            key={module.key}
            className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-backdrop transition-colors"
          >
            <input
              type="checkbox"
              className="mt-1"
              checked={modules[module.key]}
              onChange={(e) => toggle(module.key, e.target.checked)}
              aria-label={module.label}
            />
            <span>
              <span className="block text-sm font-medium text-text-primary">{module.label}</span>
              <span className="block text-xs text-text-muted mt-0.5">{module.description}</span>
            </span>
          </label>
        ))}
      </div>

      {message && (
        <p role="status" className="text-sm text-text-secondary">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90 transition-opacity disabled:opacity-50"
      >
        {saving ? 'Saving…' : 'Save module settings'}
      </button>
    </div>
  );
}
