'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  formatFeatureKeys,
  mergeFeatures,
  slugifyPlanName,
  validatePlanInput,
} from '@/lib/platform/plan-catalog';

export interface PlatformPlan {
  id: string;
  name: string;
  slug: string;
  price_monthly: number;
  features: Record<string, unknown>;
  tenant_type: string;
  max_residents: number | null;
  stripe_price_id?: string | null;
  is_custom: boolean;
  custom_features: { feature_key: string; feature_value: unknown }[];
}

const EMPTY_FORM = {
  name: '',
  slug: '',
  priceMonthly: '',
  tenantType: 'institution',
  maxResidents: '',
  stripePriceId: '',
  featureKeys: '',
};

export default function PlatformPlansPanel({
  initialPlans,
  initialError = null,
}: {
  initialPlans: PlatformPlan[];
  initialError?: string | null;
}) {
  const router = useRouter();
  const [plans, setPlans] = useState<PlatformPlan[]>(initialPlans);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const editingPlan = editingId ? plans.find((p) => p.id === editingId) ?? null : null;

  function startEdit(plan: PlatformPlan) {
    setEditingId(plan.id);
    setForm({
      name: plan.name,
      slug: plan.slug,
      priceMonthly: String(plan.price_monthly),
      tenantType: plan.tenant_type === 'individual' ? 'individual' : 'institution',
      maxResidents: plan.max_residents === null ? '' : String(plan.max_residents),
      stripePriceId: plan.stripe_price_id ?? '',
      featureKeys: formatFeatureKeys(plan.features ?? {}),
    });
    setResult(null);
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function save() {
    setResult(null);
    const checked = validatePlanInput(form);
    if (checked.error) {
      setResult({ ok: false, text: checked.error });
      return;
    }
    const value = checked.value;
    const features = mergeFeatures(value.feature_keys, editingPlan?.features ?? {});
    const payload = {
      ...(editingId ? { id: editingId } : {}),
      name: value.name,
      slug: value.slug,
      price_monthly: value.price_monthly,
      features,
      tenant_type: value.tenant_type,
      max_residents: value.max_residents,
      stripe_price_id: value.stripe_price_id,
      custom_features: editingPlan?.custom_features ?? [],
    };
    setBusy(true);
    try {
      const res = await fetch('/api/platform/plans', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        plan?: Partial<PlatformPlan>;
      };
      if (!res.ok) {
        setResult({ ok: false, text: data.error ?? 'Could not save the plan.' });
        return;
      }
      if (editingId) {
        setPlans((prev) =>
          prev.map((p) =>
            p.id === editingId
              ? {
                  ...p,
                  name: value.name,
                  slug: value.slug,
                  price_monthly: value.price_monthly,
                  features,
                  tenant_type: value.tenant_type,
                  max_residents: value.max_residents,
                  stripe_price_id: value.stripe_price_id,
                }
              : p,
          ),
        );
        setResult({ ok: true, text: `Plan "${value.name}" updated.` });
      } else {
        const createdId = data.plan?.id ?? `new-${Date.now()}`;
        setPlans((prev) => [
          ...prev,
          {
            id: createdId,
            name: value.name,
            slug: value.slug,
            price_monthly: value.price_monthly,
            features,
            tenant_type: value.tenant_type,
            max_residents: value.max_residents,
            stripe_price_id: value.stripe_price_id,
            is_custom: true,
            custom_features: [],
          },
        ]);
        setResult({ ok: true, text: `Plan "${value.name}" created.` });
      }
      resetForm();
      router.refresh();
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was saved.' });
    } finally {
      setBusy(false);
    }
  }

  async function remove(plan: PlatformPlan) {
    if (!window.confirm(`Delete custom plan "${plan.name}"? This cannot be undone.`)) return;
    setResult(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/platform/plans?id=${encodeURIComponent(plan.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setResult({ ok: false, text: data.error ?? 'Could not delete the plan.' });
        return;
      }
      setPlans((prev) => prev.filter((p) => p.id !== plan.id));
      if (editingId === plan.id) resetForm();
      setResult({ ok: true, text: `Plan "${plan.name}" deleted.` });
      router.refresh();
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was deleted.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      <section className="pf-sheet" aria-labelledby="pf-plans-form-title">
        <div className="pf-panel-head">
          <h2 id="pf-plans-form-title">{editingId ? 'Edit plan' : 'Create a plan'}</h2>
          <p>
            Subscription plans are installation-global. Saving writes a platform-admin audit row;
            only custom plans with no active subscriptions can be deleted.
          </p>
        </div>
        {initialError && (
          <p className="pf-notice pf-notice--error" role="alert">
            {initialError}
          </p>
        )}
        {result && (
          <p
            className={`pf-notice ${result.ok ? 'pf-notice--ok' : 'pf-notice--error'}`}
            role={result.ok ? 'status' : 'alert'}
          >
            {result.text}
          </p>
        )}
        <div className="pf-group grid gap-3 sm:grid-cols-2">
          <label>
            Plan name
            <input
              value={form.name}
              onChange={(e) => {
                const name = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  name,
                  slug: editingId || prev.slug ? prev.slug : slugifyPlanName(name),
                }));
              }}
              placeholder="Institution Plus"
            />
          </label>
          <label>
            Slug
            <input
              value={form.slug}
              onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
              placeholder="institution-plus"
            />
          </label>
          <label>
            Monthly price (USD)
            <input
              value={form.priceMonthly}
              inputMode="decimal"
              onChange={(e) => setForm((prev) => ({ ...prev, priceMonthly: e.target.value }))}
              placeholder="99"
            />
          </label>
          <label>
            Tenant type
            <select
              value={form.tenantType}
              onChange={(e) => setForm((prev) => ({ ...prev, tenantType: e.target.value }))}
            >
              <option value="institution">Institution</option>
              <option value="individual">Individual</option>
            </select>
          </label>
          <label>
            Max residents (blank = unlimited)
            <input
              value={form.maxResidents}
              inputMode="numeric"
              onChange={(e) => setForm((prev) => ({ ...prev, maxResidents: e.target.value }))}
              placeholder="50"
            />
          </label>
          <label>
            Stripe price ID (optional)
            <input
              value={form.stripePriceId}
              onChange={(e) => setForm((prev) => ({ ...prev, stripePriceId: e.target.value }))}
              placeholder="price_..."
            />
          </label>
          <label className="sm:col-span-2">
            Feature keys (comma separated, e.g. ai, pdf_export, sso)
            <input
              value={form.featureKeys}
              onChange={(e) => setForm((prev) => ({ ...prev, featureKeys: e.target.value }))}
              placeholder="ai, pdf_export"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2 pt-3">
          <button type="button" onClick={save} disabled={busy}>
            {busy ? 'Saving...' : editingId ? 'Save plan' : 'Create plan'}
          </button>
          {editingId && (
            <button type="button" onClick={resetForm} disabled={busy}>
              Cancel edit
            </button>
          )}
        </div>
      </section>

      <section className="pf-sheet" aria-labelledby="pf-plans-list-title">
        <div className="pf-panel-head">
          <h2 id="pf-plans-list-title">Plan catalogue ({plans.length})</h2>
        </div>
        {plans.length === 0 ? (
          <p className="pf-notice">No subscription plans found.</p>
        ) : (
          <div className="grid gap-3">
            {plans.map((plan) => (
              <article key={plan.id} className="pf-group grid gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <strong>{plan.name}</strong>{' '}
                    <code>{plan.slug}</code>{' '}
                    <span>
                      ${plan.price_monthly}/mo · {plan.tenant_type}
                      {plan.max_residents === null ? ' · unlimited' : ` · ${plan.max_residents} residents`}
                    </span>{' '}
                    {plan.is_custom && <span>· custom</span>}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => startEdit(plan)} disabled={busy}>
                      Edit {plan.name}
                    </button>
                    {plan.is_custom && (
                      <button type="button" onClick={() => remove(plan)} disabled={busy}>
                        Delete {plan.name}
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-sm">
                  Features: {formatFeatureKeys(plan.features ?? {}) || 'none'}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
