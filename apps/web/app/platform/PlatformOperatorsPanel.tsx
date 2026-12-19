'use client';

import { useState } from 'react';
import type { PlatformOperatorItem, PlatformOperatorStatus } from '@/lib/platform/operator-registry';

const STATUS_LABELS: Record<PlatformOperatorStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  revoked: 'Revoked',
};

export default function PlatformOperatorsPanel({
  initialOperators,
}: {
  initialOperators: PlatformOperatorItem[];
}) {
  const [operators, setOperators] = useState<PlatformOperatorItem[]>(initialOperators);
  const [email, setEmail] = useState('');
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const lookupByEmail = async () => {
    setLooking(true);
    setResult(null);
    try {
      const res = await fetch(
        `/api/platform/operators/lookup?email=${encodeURIComponent(email.trim())}`,
      );
      const data = (await res.json()) as {
        error?: string;
        user?: {
          user_id: string;
          email: string | null;
          has_profile: boolean;
          full_name: string | null;
          role: string | null;
          tenant_name: string | null;
        };
      };
      if (!res.ok || !data.user) {
        setResult({ ok: false, text: data.error ?? 'Could not look up that email.' });
        return;
      }
      const found = data.user;
      if (!found.has_profile) {
        setUserId('');
        setResult({
          ok: false,
          text: 'This account has no elogbook profile yet and cannot be granted platform access.',
        });
        return;
      }
      setUserId(found.user_id);
      const details = [
        found.full_name ?? found.email ?? 'user',
        found.role ? `(${found.role})` : null,
        found.tenant_name ? `at ${found.tenant_name}` : null,
      ]
        .filter(Boolean)
        .join(' ');
      setResult({
        ok: true,
        text: `Found ${details}. Review the user ID and click Grant access to confirm.`,
      });
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was changed.' });
    } finally {
      setLooking(false);
    }
  };

  const replaceOperator = (updated: Partial<PlatformOperatorItem>) => {
    if (!updated.user_id) return;
    setOperators((prev) =>
      prev.map((op) =>
        op.user_id === updated.user_id ? { ...op, ...updated } : op,
      ),
    );
  };

  const grant = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/platform/operators', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId.trim(), reason: reason.trim() || undefined }),
      });
      const data = (await res.json()) as {
        error?: string;
        operator?: Partial<PlatformOperatorItem>;
      };
      if (!res.ok || !data.operator) {
        setResult({ ok: false, text: data.error ?? 'Could not grant platform access.' });
        return;
      }
      const existing = operators.some((op) => op.user_id === data.operator!.user_id);
      if (existing) {
        replaceOperator(data.operator);
      } else {
        setOperators((prev) => [
          {
            user_id: data.operator!.user_id as string,
            display_name: 'Granted operator (reload for profile details)',
            role: null,
            status: (data.operator!.status as PlatformOperatorStatus) ?? 'active',
            reason: (data.operator!.reason as string | null) ?? null,
            granted_by: (data.operator!.granted_by as string | null) ?? null,
            created_at: (data.operator!.created_at as string) ?? new Date().toISOString(),
            updated_at: (data.operator!.updated_at as string) ?? new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      setUserId('');
      setReason('');
      setResult({ ok: true, text: 'Platform access granted. The change is in the audit trail.' });
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was changed.' });
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = async (op: PlatformOperatorItem, status: PlatformOperatorStatus) => {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(`/api/platform/operators/${encodeURIComponent(op.user_id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = (await res.json()) as {
        error?: string;
        operator?: Partial<PlatformOperatorItem>;
      };
      if (!res.ok || !data.operator) {
        setResult({ ok: false, text: data.error ?? 'Could not update operator status.' });
        return;
      }
      replaceOperator({ user_id: op.user_id, ...data.operator });
      setResult({ ok: true, text: `Operator is now ${STATUS_LABELS[status].toLowerCase()}.` });
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was changed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-operators-title">
      <div className="pf-panel-head">
        <h2 id="pf-operators-title">Platform operators</h2>
        <p>
          Installation-wide administrators. Every grant and status change is recorded in the
          platform audit trail. The last active operator cannot be suspended or revoked.
        </p>
      </div>

      <div className="pf-group">
        <h3 className="pf-group__title">Grant platform access</h3>
        <div className="pf-field">
          <label htmlFor="pf-operator-email">Find user by email</label>
          <input
            id="pf-operator-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value.trim())}
            placeholder="name@example.com"
            className="pf-input"
          />
          <p className="pf-hint">Exact email address. Fills the user ID below; nothing changes until you grant.</p>
        </div>
        <div className="pf-field">
          <label htmlFor="pf-operator-user-id">User ID (UUID)</label>
          <input
            id="pf-operator-user-id"
            value={userId}
            onChange={(e) => setUserId(e.target.value.trim())}
            placeholder="00000000-0000-0000-0000-000000000000"
            className="pf-input"
          />
        </div>
        <div className="pf-field">
          <label htmlFor="pf-operator-reason">Reason (optional)</label>
          <input
            id="pf-operator-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, 300))}
            className="pf-input"
          />
        </div>
      </div>

      <div className="pf-savebar">
        <button
          type="button"
          onClick={lookupByEmail}
          disabled={looking || busy || !email.trim()}
          className="pf-btn"
        >
          {looking ? 'Looking up…' : 'Look up'}
        </button>
        <button
          type="button"
          onClick={grant}
          disabled={busy || looking || !userId.trim()}
          className="pf-btn pf-btn--primary"
        >
          {busy ? 'Working…' : 'Grant access'}
        </button>
        {result && (
          <p role="status" className={result.ok ? 'pf-result' : 'pf-result pf-result--error'}>
            {result.text}
          </p>
        )}
      </div>

      <div className="pf-table-wrap">
        <table className="pf-table">
          <caption className="sr-only">Platform operators</caption>
          <thead>
            <tr>
              <th scope="col">Operator</th>
              <th scope="col">Status</th>
              <th scope="col">Reason</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {operators.length === 0 && (
              <tr>
                <td colSpan={4}>No operators returned.</td>
              </tr>
            )}
            {operators.map((op) => (
              <tr key={op.user_id}>
                <td data-label="Operator">
                  <span className="pf-name">{op.display_name}</span>
                  <br />
                  <code className="pf-cell-code">{op.user_id}</code>
                </td>
                <td data-label="Status">{STATUS_LABELS[op.status]}</td>
                <td data-label="Reason">{op.reason ?? '—'}</td>
                <td data-label="Actions">
                  {op.status === 'active' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => changeStatus(op, 'suspended')}
                        disabled={busy}
                        className="pf-btn"
                      >
                        Suspend
                      </button>{' '}
                      <button
                        type="button"
                        onClick={() => changeStatus(op, 'revoked')}
                        disabled={busy}
                        className="pf-btn"
                      >
                        Revoke
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => changeStatus(op, 'active')}
                      disabled={busy}
                      className="pf-btn pf-btn--primary"
                    >
                      Reactivate
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
