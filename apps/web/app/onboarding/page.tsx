'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type Role = 'resident' | 'supervisor' | 'director';

interface Profile {
  id: string;
  tenant_id: string;
  role: Role;
  full_name: string | null;
  specialty: string | null;
}

export default function OnboardingPage() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'error' | 'ready'>('loading');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [fullName, setFullName] = useState('');
  const [specialty, setSpecialty] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadProfile = async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/login'); return; }

      const { data: p } = await supabase
        .from('profiles')
        .select('id, tenant_id, role, full_name, specialty, onboarding_completed')
        .eq('user_id', user.id)
        .single();

      if (p?.onboarding_completed) {
        const { data: tenant } = await supabase
          .from('tenants')
          .select('slug')
          .eq('id', p.tenant_id)
          .maybeSingle();
        // `.single()` threw a TypeError here when the tenant row was absent.
        router.replace(tenant?.slug ? `/${tenant.slug}/dashboard` : '/login');
        return;
      }
      if (p) {
        setProfile(p as Profile);
        setLoadState('ready');
      } else {
        setLoadState('error');
      }
    };
    loadProfile();
  }, [router]);

  useEffect(() => {
    if (loadState === 'ready') titleRef.current?.focus();
  }, [step, loadState]);

  const specialties = ['Surgery', 'Internal Medicine', 'Pediatrics', 'Emergency', 'Radiology', 'Cardiology', 'Neurology', 'Orthopedics', 'Psychiatry'];

  const completeOnboarding = async () => {
    if (!profile) return;
    setLoading(true);
    const supabase = createClient();
    const { error } = await supabase
      .from('profiles')
      // Role is assigned by the tenant admin / invite. Writing it here tripped
      // the authorize_role_change trigger for everyone who picked supervisor or
      // director, and would be a self-escalation path otherwise.
      .update({ full_name: fullName, specialty, onboarding_completed: true })
      .eq('id', profile.id);

    if (error) {
      setError(error.message);
    } else {
      const { data: tenant } = await supabase
        .from('tenants')
        .select('slug')
        .eq('id', profile.tenant_id)
        .maybeSingle();
      if (tenant?.slug) router.replace(`/${tenant.slug}/dashboard`);
      else setError('Your institution could not be found. Contact your administrator.');
    }
    setLoading(false);
  };

  if (loadState === 'error') {
    return (
      <div className="o-page">
        <div className="o-sheet">
          <div className="o-brand">
            <span className="o-brand__mark" aria-hidden="true">EL</span>
            <div>
              <p className="o-brand__name">E-Logbook</p>
              <p className="o-brand__note">First-run setup</p>
            </div>
          </div>
          <h1 className="o-title">We couldn&apos;t load your account</h1>
          <p className="o-lede">
            Sign in again, or contact your program administrator if this keeps happening.
          </p>
          <div className="o-actions o-actions--center">
            <a href="/login" className="o-btn o-btn--primary">Back to sign-in</a>
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="o-page">
        <div className="o-sheet" aria-busy="true">
          <div className="o-brand">
            <span className="o-brand__mark" aria-hidden="true">EL</span>
            <div>
              <p className="o-brand__name">E-Logbook</p>
              <p className="o-brand__note">Preparing your account</p>
            </div>
          </div>
          <div className="o-skeleton o-skeleton--title" />
          <div className="o-skeleton" />
          <div className="o-skeleton o-skeleton--short" />
          <p className="sr-only">Loading your account</p>
        </div>
      </div>
    );
  }

  return (
    <div id="main-content" className="o-page">
      <div className="o-sheet">
        <div className="o-brand">
          <span className="o-brand__mark" aria-hidden="true">EL</span>
          <div>
            <p className="o-brand__name">E-Logbook</p>
            <p className="o-brand__note">First-run setup</p>
          </div>
        </div>

        <div
          className="o-rail"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={2}
          aria-valuenow={step}
          aria-label={`Step ${step} of 2: ${step === 1 ? 'Account' : 'Profile'}`}
        >
          <span className="o-rail__seg o-rail__seg--done" />
          <span className={'o-rail__seg' + (step === 2 ? ' o-rail__seg--done' : '')} />
        </div>

        {step === 1 && (
          <>
            <div className="o-step">
              <div className="o-step__icon o-step__icon--accent">
                <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path d="M10 8a3 3 0 100-6 3 3 0 000 6zM3.465 14.493a1.23 1.23 0 00.41 1.412A9.957 9.957 0 0010 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 00-13.074.003z" />
                </svg>
              </div>
              <h1 className="o-title" ref={titleRef} tabIndex={-1}>Welcome to E-Logbook</h1>
              <p className="o-lede">
                You are joining as <strong>{profile.role.replace('_', ' ')}</strong>. Your program
                administrator sets roles, so contact them if this is wrong.
              </p>
            </div>
            <div className="o-actions o-actions--center">
              <button type="button" onClick={() => setStep(2)} className="o-btn o-btn--primary">
                Continue
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="o-step">
              <div className="o-step__icon o-step__icon--accent">
                <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path d="M10 8a3 3 0 100-6 3 3 0 000 6zM3.465 14.493a1.23 1.23 0 00.41 1.412A9.957 9.957 0 0010 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 00-13.074.003z" />
                </svg>
              </div>
              <h1 className="o-title" ref={titleRef} tabIndex={-1}>Your profile</h1>
              <p className="o-lede">Enter your details so the logbook can address you correctly.</p>
            </div>

            <div className="o-form">
              <div className="o-field">
                <label htmlFor="full-name">Full name</label>
                <input
                  id="full-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="o-input"
                  placeholder="Dr. Jane Smith"
                />
              </div>
              <div className="o-field">
                <label htmlFor="specialty">Specialty</label>
                <select
                  id="specialty"
                  value={specialty}
                  onChange={(e) => setSpecialty(e.target.value)}
                  className="o-select"
                >
                  <option value="">Select specialty</option>
                  {specialties.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>

              {error && <p role="alert" className="o-note o-note--error">{error}</p>}

              <div className="o-actions o-actions--split">
                <button type="button" onClick={() => setStep(1)} className="o-btn o-btn--secondary">
                  Back
                </button>
                <button
                  type="button"
                  onClick={completeOnboarding}
                  disabled={loading || !fullName}
                  className="o-btn o-btn--primary"
                >
                  {loading ? 'Saving…' : 'Complete setup'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
