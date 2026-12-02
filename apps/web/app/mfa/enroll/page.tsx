'use client';

import { createClient } from '@/lib/supabase/client';
import { safeRelativePath } from '@/lib/safe-redirect';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import ErrorDisplay from '@/components/ErrorDisplay';
import AuthShell from '@/components/auth/AuthShell';

export default function MfaEnrollPage() {
  return (
    <Suspense fallback={<MfaEnrollFallback />}>
      <MfaEnrollInner />
    </Suspense>
  );
}

function MfaEnrollFallback() {
  return (
    <AuthShell
      title="Set up MFA"
      line="Scan the QR code with your authenticator app, then enter the 6-digit code."
    >
      <p className="auth-status" role="status">Loading…</p>
    </AuthShell>
  );
}

function MfaEnrollInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [qr, setQr] = useState<{ uri: string; secret: string; factorId: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const supabase = createClient();
  const next = params.get('next') ?? '/dashboard';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Authenticator app',
      });
      if (cancelled) return;
      if (enrollError) {
        setError('Unable to start MFA enrollment. Please try again.');
        return;
      }
      setQr({
        uri: data.totp.uri,
        secret: data.totp.secret,
        factorId: data.id,
      });
    })();
    return () => { cancelled = true; };
  }, [supabase.auth.mfa]);

  const handleVerify = async () => {
    if (!qr) return;
    setError('');
    setLoading(true);
    // Supabase MFA: verify() requires the challengeId from a fresh challenge().
    const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
      factorId: qr.factorId,
    });
    if (challengeError || !challengeData) {
      setError('Failed to start verification. Please try again.');
      setLoading(false);
      return;
    }
    const { error: verifyError } = await supabase.auth.mfa.verify({
      factorId: qr.factorId,
      challengeId: challengeData.id,
      code,
    });
    if (verifyError) {
      setError('Invalid verification code. Please check and re-enter.');
      setLoading(false);
      return;
    }

    // Codes are shown exactly once. Do not navigate until they are issued, so
    // the user cannot finish enrollment without a recovery path.
    const { data: codes, error: codesError } = await supabase.rpc('issue_mfa_recovery_codes');
    if (codesError || !Array.isArray(codes) || codes.length === 0) {
      setError('MFA is enabled, but recovery codes could not be created. Click Verify again to retry.');
      setLoading(false);
      return;
    }
    setRecoveryCodes(codes as string[]);
    setLoading(false);
  };

  if (recoveryCodes) {
    return (
      <AuthShell
        title="Save your recovery codes"
        line="Each code works once if you lose your authenticator. They are shown only now."
      >
        <div className="auth-form">
          <div className="auth-codes">
            {recoveryCodes.map((recoveryCode) => (
              <span key={recoveryCode}>{recoveryCode}</span>
            ))}
          </div>
          <button
            type="button"
            className="auth-submit rounded-full"
            onClick={() => router.push(safeRelativePath(next))}
          >
            I have saved these codes
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Set up MFA"
      line="Scan the QR code with your authenticator app, then enter the 6-digit code."
    >
      {qr ? (
        <div className="auth-form">
          <div className="auth-qr">
            <QRCodeSVG value={qr.uri} size={184} role="img" aria-label="Authenticator app setup QR code" />
          </div>
          <details className="auth-details">
            <summary>Can&apos;t scan? Enter manually</summary>
            <code className="auth-secret">{qr.secret}</code>
          </details>
          <div className="auth-field">
            <label htmlFor="mfa-code" className="auth-label">Authentication code</label>
            <input
              id="mfa-code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              aria-label="6-digit authentication code"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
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
        </div>
      ) : error ? (
        <div className="auth-form">
          <ErrorDisplay message={error} />
          <a href="/settings" className="auth-link">Back to settings</a>
        </div>
      ) : (
        <p className="auth-status" role="status">Generating QR…</p>
      )}
    </AuthShell>
  );
}
