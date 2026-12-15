'use client';

import { createClient } from '@/lib/supabase/client';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { loginAction } from './actions';
import { safeRelativePath } from '@/lib/safe-redirect';
import ErrorDisplay from '@/components/ErrorDisplay';
import AuthShell from '@/components/auth/AuthShell';
import AuthField from '@/components/auth/AuthField';

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
    </svg>
  );
}

function ForgotPasswordForm({ email, onEmailChange, onBack }: { email: string; onEmailChange: (value: string) => void; onBack: () => void }) {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleReset = async () => {
    setError('');
    setLoading(true);
    // The server route applies the per-account throttle and gives the same
    // answer for known and unknown addresses. It also keeps GoTrue's wording
    // out of the UI.
    try {
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.status === 429) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        setError(payload.error || 'Too many reset requests. Please wait before trying again.');
      } else if (!res.ok) {
        setError('Unable to send reset email. Please try again.');
      } else {
        setSent(true);
      }
    } catch {
      setError('Unable to connect. Please try again.');
    }
    setLoading(false);
  };

  if (sent) {
    return (
      <AuthShell
        brandHeading
        title="Check your email"
        line={<>We sent password reset instructions to <strong>{email}</strong>.</>}
      >
        <div className="auth-success">
          <span className="auth-success__mark">
            <CheckIcon />
          </span>
          <p className="auth-note">Open the link in that email to choose a new password.</p>
          <button type="button" onClick={onBack} className="auth-quiet">
            Back to sign in
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      brandHeading
      title="Reset password"
      line={"Enter your email and we'll send you a reset link."}
    >
      <div className="auth-form">
        <AuthField
          id="reset-email"
          label="Email"
          type="email"
          value={email}
          onChange={onEmailChange}
          placeholder="doctor@hospital.org"
          autoComplete="email"
          required
        />
        {error && <ErrorDisplay message={error} />}
        <button
          type="button"
          onClick={handleReset}
          disabled={loading || !email.trim()}
          className="auth-submit rounded-full"
        >
          {loading ? <span className="auth-spinner" aria-hidden="true" /> : null}
          {loading ? 'Sending…' : 'Send reset link'}
        </button>
        <button type="button" onClick={onBack} className="auth-quiet">
          Back to sign in
        </button>
      </div>
    </AuthShell>
  );
}

function SuccessState({ email }: { email: string }) {
  return (
    <AuthShell brandHeading title="Check your email" line={<>We sent a magic link to <strong>{email}</strong>.</>}>
      <div className="auth-success">
        <span className="auth-success__mark">
          <CheckIcon />
        </span>
        <p className="auth-note">Click the link in the email to sign in. The link expires in 1 hour.</p>
      </div>
    </AuthShell>
  );
}

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [sent, setSent] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const supabase = createClient();
  const router = useRouter();

  const handleOtpLogin = async () => {
    setError('');
    setLoading(true);
    const params = new URLSearchParams(window.location.search);
    const next = safeRelativePath(params.get('next'));
    const redirectTo = next !== '/'
      ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`
      : `${window.location.origin}/auth/callback`;
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectTo },
    });
    if (otpError) {
      setError('Failed to send verification code. Please try again.');
    } else {
      setSent(true);
    }
    setLoading(false);
  };

  const handlePasswordLogin = async () => {
    setError('');
    setLoading(true);

    const params = new URLSearchParams(window.location.search);
    const next = safeRelativePath(params.get('next'));
    const isSafeNext =
      next !== '/' &&
      next.startsWith('/') &&
      !next.startsWith('//') &&
      !next.startsWith('/\\') &&
      !next.includes('://');

    // Password login goes through the server route so the per-account
    // throttle applies and the failure text is uniform for unknown addresses.
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        redirectUrl?: string;
      };

      if (res.ok) {
        router.push(isSafeNext ? next : payload.redirectUrl || '/dashboard');
        return;
      }
      if (res.status === 400 || res.status === 401) {
        setError(payload.error || 'Invalid email or password.');
        setLoading(false);
        return;
      }
      if (res.status === 429) {
        setError(payload.error || 'Too many attempts. Please wait before trying again.');
        setLoading(false);
        return;
      }
      // 5xx: the route itself failed — fall through to the server action.
    } catch {
      // Network failure: fall through to the server action below.
    }

    // Fallback: server action login (kept for a route/network failure).
    try {
      const result = await loginAction(email, password);
      if (result.error) {
        setError(result.error);
        setLoading(false);
        return;
      }
      if (isSafeNext) {
        router.push(next);
      } else {
        router.push(result.redirectUrl || '/dashboard');
      }
    } catch {
      setError('Unable to connect. Please try again.');
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (password) {
      handlePasswordLogin();
    } else {
      handleOtpLogin();
    }
  };

  if (showForgot) {
    return <ForgotPasswordForm email={email} onEmailChange={setEmail} onBack={() => setShowForgot(false)} />;
  }

  if (sent) {
    return <SuccessState email={email} />;
  }

  return (
    <AuthShell
      brandHeading
      title="Sign in to your account"
      below={
        <p className="auth-legal">
          By signing in, you agree to the{' '}
          <Link href="/terms" className="auth-link">Terms</Link> and{' '}
          <Link href="/privacy" className="auth-link">Privacy</Link> notice.
        </p>
      }
    >
      {/* Demo credentials banner (dev/staging only, never rendered in production builds, SEC2-006/UX2-005) */}
      {process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SHOW_DEMO_BANNER === 'true' && (
        <div className="auth-demo" aria-label="Demo accounts">
          <p className="auth-demo__title">Demo accounts</p>
          <p className="auth-demo__row"><code>resident@demo.com</code> (resident)</p>
          <p className="auth-demo__row"><code>supervisor@demo.com</code> (supervisor)</p>
          <p className="auth-demo__row"><code>director@demo.com</code> (director)</p>
          <p className="auth-demo__row"><code>admin@demo.com</code> (institution admin)</p>
          <p className="auth-demo__row"><code>platform@demo.com</code> (platform admin)</p>
          <p className="auth-demo__row auth-demo__row--quiet">Password: <code>password123!</code> for all</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="auth-form">
        <AuthField
          id="email"
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          placeholder="doctor@hospital.org"
          autoComplete="email"
          required
        />
        <div className="auth-field-block">
          <AuthField
            id="password"
            label="Password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={setPassword}
            placeholder="Enter password"
            autoComplete="current-password"
            rightElement={
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="auth-reveal"
              >
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            }
          />
          <p className="auth-hint">Leave blank to receive a magic link.</p>
        </div>
        <div className="auth-row auth-row--end">
          <button
            type="button"
            onClick={() => setShowForgot(true)}
            className="auth-quiet"
          >
            Forgot password?
          </button>
        </div>

        {error && <ErrorDisplay message={error} />}

        <button
          type="submit"
          disabled={!email || loading}
          className="auth-submit rounded-full"
        >
          {loading ? <span className="auth-spinner" aria-hidden="true" /> : null}
          {loading
            ? 'Signing in…'
            : password
            ? 'Sign in'
            : 'Send magic link'}
        </button>
      </form>
    </AuthShell>
  );
}
