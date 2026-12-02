'use client';

import { createClient } from '@/lib/supabase/client';
import { safeRelativePath } from '@/lib/safe-redirect';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';
import AuthShell from '@/components/auth/AuthShell';

type Factor = { id: string; type: 'totp' };

export default function MfaVerifyPage() {
  return (
    <Suspense fallback={<MfaVerifyFallback />}>
      <MfaVerifyInner />
    </Suspense>
  );
}

function MfaVerifyFallback() {
  return (
    <AuthShell title="Verify with MFA" line="Enter the 6-digit code from your authenticator app.">
      <p className="auth-status" role="status">Loading…</p>
    </AuthShell>
  );
}

function MfaVerifyInner() {
  const router = useRouter();
  const params = useSearchParams();
  const supabase = createClient();
  const next = params.get('next') ?? '/dashboard';
  const [factor, setFactor] = useState<Factor | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: listError } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;
      if (listError) {
        setError('Unable to load security factors. Please refresh and try again.');
        return;
      }
      const totp = data?.totp?.[0];
      if (!totp) {
        router.replace(`/mfa/enroll?next=${encodeURIComponent(next)}`);
        return;
      }
      setFactor({ id: totp.id, type: 'totp' });
    })();
    return () => { cancelled = true; };
  }, [supabase.auth.mfa, router, next]);

  const handleVerify = async () => {
    if (!factor) return;
    setError('');
    setLoading(true);
    // Supabase MFA: verify() requires the challengeId from a fresh challenge().
    const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
      factorId: factor.id,
    });
    if (challengeError || !challengeData) {
      setError('Failed to start verification. Please try again.');
      setLoading(false);
      return;
    }
    const { error: verifyError } = await supabase.auth.mfa.verify({
      factorId: factor.id,
      challengeId: challengeData.id,
      code,
    });
    if (verifyError) {
      setError('Invalid verification code. Please check and re-enter.');
      setLoading(false);
      return;
    }
    router.push(safeRelativePath(next));
  };

  const handleRecovery = async () => {
    setError('');
    setLoading(true);
    const res = await fetch('/api/auth/mfa/recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: recoveryCode.trim() }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setLoading(false);
    if (!res.ok) {
      setError(body.error ?? 'Could not use the recovery code.');
      return;
    }
    router.replace('/login?recovery=success');
  };

  return (
    <AuthShell title="Verify with MFA" line="Enter the 6-digit code from your authenticator app.">
      {factor ? (
        <div className="auth-form">
          <div className="auth-field">
            <label htmlFor="mfa-verify-code" className="auth-label">Authentication code</label>
            <input
              id="mfa-verify-code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              aria-label="6-digit authentication code"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              autoFocus
              className="auth-input auth-code"
            />
          </div>
          {error && <ErrorDisplay message={error} />}
          <button
            type="button"
            onClick={handleVerify}
            disabled={code.length < 6 || loading}
            className="auth-submit rounded-full"
          >
            {loading ? <span className="auth-spinner" aria-hidden="true" /> : null}
            {loading ? 'Verifying…' : 'Verify'}
          </button>

          {showRecovery ? (
            <div className="auth-form">
              <hr className="auth-divider" />
              <p className="auth-hint">
                A recovery code removes this factor and signs you out; you will enroll again.
              </p>
              <div className="auth-field">
                <label htmlFor="recovery-code" className="auth-label">Recovery code</label>
                <input
                  id="recovery-code"
                  type="text"
                  aria-label="Recovery code"
                  value={recoveryCode}
                  onChange={(event) => setRecoveryCode(event.target.value)}
                  placeholder="Recovery code"
                  className="auth-input auth-input--mono"
                />
              </div>
              <button
                type="button"
                onClick={handleRecovery}
                disabled={recoveryCode.trim().length < 16 || loading}
                className="auth-secondary"
              >
                Use recovery code
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowRecovery(true)}
              className="auth-quiet"
            >
              Use a recovery code
            </button>
          )}
        </div>
      ) : error ? (
        <ErrorDisplay message={error} />
      ) : (
        <p className="auth-status" role="status">Checking factors…</p>
      )}
    </AuthShell>
  );
}
