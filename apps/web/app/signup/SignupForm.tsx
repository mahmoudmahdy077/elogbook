'use client';

import { createClient } from '@/lib/supabase/client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import ErrorDisplay from '@/components/ErrorDisplay';
import AuthShell from '@/components/auth/AuthShell';
import AuthField from '@/components/auth/AuthField';

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
    </svg>
  );
}

function SuccessState({ email }: { email: string }) {
  return (
    <AuthShell brandHeading title="Check your email" line={<>We sent a confirmation link to <strong>{email}</strong>.</>}>
      <div className="auth-success">
        <span className="auth-success__mark">
          <CheckIcon />
        </span>
        <p className="auth-note">Click the link in the email to verify your account. The link expires in 1 hour.</p>
      </div>
    </AuthShell>
  );
}

interface SignupFormProps {
  planSlug: string | null;
  tenantSlug?: string | null;
}

export default function SignupForm({ planSlug, tenantSlug }: SignupFormProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const supabase = createClient();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email || !password || !fullName.trim()) return;
    setError('');
    setLoading(true);

    const { error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=/onboarding`,
        data: {
          plan_slug: planSlug ?? undefined,
          tenant_slug: tenantSlug ?? undefined,
          role: 'resident',
          full_name: fullName.trim(),
        },
      },
    });

    if (signUpError) {
      setError(signUpError.message);
      setLoading(false);
    } else {
      setSent(true);
      setLoading(false);
    }
  };

  if (sent) {
    return <SuccessState email={email} />;
  }

  return (
    <AuthShell
      brandHeading
      title="Create your account"
      below={
        <>
          <p className="auth-legal">
            By creating an account you agree to the{' '}
            <Link href="/terms" className="auth-link">Terms</Link> and{' '}
            <Link href="/privacy" className="auth-link">Privacy</Link> notice.
          </p>
          <p className="auth-note">
            Already have an account?{' '}
            <Link href="/login" className="auth-link">
              Sign in
            </Link>
          </p>
        </>
      }
    >
      {planSlug && (
        <p className="auth-plan">
          Selected plan: <strong>{planSlug}</strong>
        </p>
      )}
      {tenantSlug && (
        <p className="auth-plan">
          Registering for institution: <strong>{tenantSlug}</strong>
        </p>
      )}

      <form onSubmit={handleSubmit} className="auth-form">
        <AuthField
          id="fullName"
          label="Full name"
          type="text"
          value={fullName}
          onChange={setFullName}
          placeholder="Your full name"
          autoComplete="name"
          required
        />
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
        <AuthField
          id="password"
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          placeholder="Create a password"
          autoComplete="new-password"
          required
        />

        {error && <ErrorDisplay message={error} />}

        <button
          type="submit"
          disabled={!email || !password || loading}
          className="auth-submit rounded-full"
        >
          {loading ? <span className="auth-spinner" aria-hidden="true" /> : null}
          {loading ? 'Creating account…' : 'Create account'}
        </button>
      </form>

      <input type="hidden" name="plan" value={planSlug ?? ''} />
    </AuthShell>
  );
}
