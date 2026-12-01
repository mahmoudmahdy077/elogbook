'use client';

import { createClient } from '@/lib/supabase/client';
import { safeRelativePath } from '@/lib/safe-redirect';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import ErrorDisplay from '@/components/ErrorDisplay';

export default function MfaEnrollPage() {
  return (
    <Suspense fallback={<MfaEnrollFallback />}>
      <MfaEnrollInner />
    </Suspense>
  );
}

function MfaEnrollFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-backdrop p-4">
      <div className="w-full max-w-md panel p-8">
        <h1 className="text-2xl font-heading font-bold text-center">Set up MFA</h1>
        <p className="text-sm text-text-muted text-center mt-4">Loading…</p>
      </div>
    </div>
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
      <div className="flex min-h-screen items-center justify-center bg-backdrop p-4">
        <div className="w-full max-w-md panel p-8 space-y-4">
          <h1 className="text-2xl font-heading font-bold text-center">Save your recovery codes</h1>
          <p className="text-sm text-text-muted text-center">
            Each code works once if you lose your authenticator. They are shown only now.
          </p>
          <div className="grid grid-cols-2 gap-2 font-mono text-sm bg-default-100 rounded-lg p-4">
            {recoveryCodes.map((recoveryCode) => (
              <span key={recoveryCode}>{recoveryCode}</span>
            ))}
          </div>
          <button
            type="button"
            className="w-full rounded-lg bg-primary text-white py-2.5 text-sm font-medium"
            onClick={() => router.push(safeRelativePath(next))}
          >
            I have saved these codes
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-backdrop p-4">
      <div className="w-full max-w-md panel p-8 space-y-4">
        <h1 className="text-2xl font-heading font-bold text-center">Set up MFA</h1>
        <p className="text-sm text-text-muted text-center">
          Scan this URI in your authenticator app, then enter the 6-digit code.
        </p>
        {qr ? (
          <div className="space-y-3">
            <div className="flex flex-col items-center gap-4">
              <div className="bg-surface-solid p-4 rounded-lg">
                <QRCodeSVG value={qr.uri} size={200} role="img" aria-label="Authenticator app setup QR code" />
              </div>
              <p className="text-xs text-text-muted">Scan with your authenticator app</p>
              <details className="text-xs text-text-muted w-full">
                <summary>Can&apos;t scan? Enter manually</summary>
                <code className="block mt-2 p-2 bg-neutral-dark rounded text-xs break-all">{qr.secret}</code>
              </details>
            </div>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              aria-label="6-digit authentication code"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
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
          </div>
        ) : error ? (
          <div className="space-y-3">
            <ErrorDisplay message={error} />
            <a href="/settings" className="block text-center text-sm text-fg-primary underline">
              Back to settings
            </a>
          </div>
        ) : (
          <p className="text-sm text-text-muted" role="status">Generating QR…</p>
        )}
      </div>
    </div>
  );
}
