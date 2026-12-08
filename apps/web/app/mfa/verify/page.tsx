'use client';

import { createClient } from '@/lib/supabase/client';
import { safeRelativePath } from '@/lib/safe-redirect';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import ErrorDisplay from '@/components/ErrorDisplay';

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
    <div className="flex min-h-screen items-center justify-center bg-backdrop p-4">
      <div className="w-full max-w-md panel p-8">
        <h1 className="text-2xl font-heading font-bold text-center">Verify with MFA</h1>
        <p className="text-sm text-text-muted text-center mt-4">Loading…</p>
      </div>
    </div>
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
    <div className="flex min-h-screen items-center justify-center bg-backdrop p-4">
      <div className="w-full max-w-md panel p-8 space-y-4">
        <h1 className="text-2xl font-heading font-bold text-center">Verify with MFA</h1>
        <p className="text-sm text-text-muted text-center">
          Enter the 6-digit code from your authenticator app.
        </p>
        {factor ? (
          <div className="space-y-3">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              aria-label="6-digit authentication code"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              autoFocus
              className="w-full px-3 py-2 rounded-lg bg-neutral-dark border border-border text-text-secondary text-sm"
            />
            {error && <ErrorDisplay message={error} />}
            <button
              onClick={handleVerify}
              disabled={code.length < 6 || loading}
              className="w-full py-2.5 rounded-lg bg-primary text-text-on-primary text-sm font-medium hover:bg-primary-hover disabled:opacity-40"
            >
              {loading ? 'Verifying…' : 'Verify'}
            </button>

            {showRecovery ? (
              <div className="space-y-2 pt-2 border-t border-border">
                <p className="text-xs text-text-muted">
                  A recovery code removes this factor and signs you out; you will enroll again.
                </p>
                <input
                  type="text"
                  aria-label="Recovery code"
                  value={recoveryCode}
                  onChange={(event) => setRecoveryCode(event.target.value)}
                  placeholder="Recovery code"
                  className="w-full px-3 py-2 rounded-lg bg-neutral-dark border border-border text-text-secondary text-sm font-mono"
                />
                <button
                  onClick={handleRecovery}
                  disabled={recoveryCode.trim().length < 16 || loading}
                  className="w-full py-2 rounded-lg border border-border text-sm font-medium disabled:opacity-40"
                >
                  Use recovery code
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowRecovery(true)}
                className="w-full text-xs text-text-muted hover:text-text-secondary underline"
              >
                Lost your authenticator? Use a recovery code
              </button>
            )}
          </div>
        ) : (
          <p className="text-sm text-text-muted">Checking factors…</p>
        )}
      </div>
    </div>
  );
}
