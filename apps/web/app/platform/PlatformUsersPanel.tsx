'use client';

import { useState } from 'react';
import {
  filterPlatformUsers,
  roleLabel,
  type PlatformUserItem,
} from '@/lib/platform/user-directory';

export default function PlatformUsersPanel({
  initialUsers,
  initialError = null,
}: {
  initialUsers: PlatformUserItem[];
  initialError?: string | null;
}) {
  const [users, setUsers] = useState<PlatformUserItem[]>(initialUsers);
  const [error, setError] = useState<string | null>(initialError);
  const [query, setQuery] = useState('');
  const [resetId, setResetId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const visible = filterPlatformUsers(users, query);

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/platform/users?limit=100');
      const data = (await res.json().catch(() => ({}))) as {
        users?: PlatformUserItem[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.users)) {
        setError(data.error ?? 'Could not load the user directory.');
        return;
      }
      setUsers(data.users);
    } catch {
      setError('Network error. The user directory was not refreshed.');
    } finally {
      setBusy(false);
    }
  };

  const startReset = (user: PlatformUserItem) => {
    setResetId(user.id);
    setReason('');
    setResult(null);
  };

  const cancelReset = () => {
    setResetId(null);
    setReason('');
  };

  const submitReset = async (user: PlatformUserItem) => {
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setResult({ ok: false, text: 'Enter a reason of at least 3 characters for the audit log.' });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(`/api/platform/users/${encodeURIComponent(user.id)}/mfa-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        factors_removed?: number;
      };
      if (!res.ok) {
        setResult({ ok: false, text: data.error ?? 'Could not reset MFA factors.' });
        return;
      }
      setResetId(null);
      setReason('');
      setResult({
        ok: true,
        text: `MFA reset for ${user.fullName}. ${data.factors_removed ?? 0} factor(s) removed; the user must sign in again and enroll a new authenticator.`,
      });
    } catch {
      setResult({ ok: false, text: 'Network error. Nothing was changed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pf-sheet" aria-labelledby="pf-users-title">
      <div className="pf-panel-head">
        <h2 id="pf-users-title">Users</h2>
        <p>
          Find a user across tenants. Resetting MFA removes every authenticator factor and revokes
          the user&apos;s sessions; each reset requires a reason and is written to the audit trail.
          It never issues a bypass.
        </p>
      </div>

      <div className="pf-group">
        <div className="pf-field">
          <label htmlFor="pf-user-search">Search users</label>
          <input
            id="pf-user-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, role, status, or tenant"
          />
        </div>
        <div className="pf-editor__actions">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy}
            className="pf-btn pf-btn--secondary"
          >
            {busy ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {error ? (
        <p className="pf-notice pf-notice--error" role="alert">
          {error}
        </p>
      ) : null}

      {result ? (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={result.ok ? 'pf-note pf-note--success' : 'pf-notice pf-notice--error'}
        >
          {result.text}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="pf-note">
          {users.length === 0 ? 'No users found.' : 'No users match this search.'}
        </p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {visible.map((user) => (
            <li key={user.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{user.fullName}</p>
                  <p className="text-xs text-text-muted">
                    {roleLabel(user.role)} · {user.status} · {user.tenantName}
                    {user.tenantSlug ? ` (${user.tenantSlug})` : ''}
                  </p>
                </div>
                {resetId === user.id ? (
                  <span className="pf-chip">Confirm reset</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => startReset(user)}
                    disabled={busy}
                    className="pf-btn pf-btn--secondary"
                  >
                    Reset MFA
                  </button>
                )}
              </div>

              {resetId === user.id ? (
                <div className="mt-3 rounded-lg border border-border p-3">
                  <label htmlFor={`pf-mfa-reason-${user.id}`} className="mb-1 block text-xs font-medium">
                    Reason (required for the audit log)
                  </label>
                  <input
                    id={`pf-mfa-reason-${user.id}`}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={300}
                    placeholder="Lost authenticator, identity verified"
                    disabled={busy}
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void submitReset(user)}
                      disabled={busy || reason.trim().length < 3}
                      className="pf-btn pf-btn--primary"
                    >
                      {busy ? 'Resetting…' : 'Confirm reset MFA'}
                    </button>
                    <button
                      type="button"
                      onClick={cancelReset}
                      disabled={busy}
                      className="pf-btn pf-btn--secondary"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
