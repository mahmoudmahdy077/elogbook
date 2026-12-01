'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import AuthShell from '@/components/auth/AuthShell';

const MIN_PASSWORD_LENGTH = 8;

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    const supabase = createClient();

    // Revoke every token minted before this new password. The RPC takes no
    // target and bumps auth.uid() only; the current session becomes stale
    // immediately, so sign out and force a fresh sign-in afterwards.
    const { error: bumpError } = await supabase.rpc('bump_own_auth_epoch');
    if (bumpError) {
      setLoading(false);
      setError('Could not secure the account session. Request a new reset link and try again.');
      return;
    }

    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (!updateError) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    setLoading(false);

    if (updateError) {
      setError('Could not update your password. The reset link may have expired, request a new one.');
      return;
    }

    router.replace('/login?reset=success');
  };

  return (
    <AuthShell
      title="Choose a new password"
      line="You followed a password reset link. Set a new password for your account."
    >
      <form onSubmit={handleSubmit} className="auth-form">
        <div className="auth-field">
          <label htmlFor="new-password" className="auth-label">
            New password
          </label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="auth-input"
          />
        </div>
        <div className="auth-field">
          <label htmlFor="confirm-password" className="auth-label">
            Confirm password
          </label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="auth-input"
          />
        </div>

        {error && (
          <p role="alert" className="auth-alert">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || !password || !confirm}
          className="auth-submit rounded-full"
        >
          {loading ? <span className="auth-spinner" aria-hidden="true" /> : null}
          {loading ? 'Saving…' : 'Update password'}
        </button>
      </form>
    </AuthShell>
  );
}
