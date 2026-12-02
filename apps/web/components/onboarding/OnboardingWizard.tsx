'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/Toast';
import StepProfile from '@/components/onboarding/StepProfile';
import StepSpecialty from '@/components/onboarding/StepSpecialty';
import StepTour from '@/components/onboarding/StepTour';

const STEPS = ['Profile', 'Specialty', 'Tour', 'First case', 'Goals'];

interface OnboardingWizardProps {
  tenantSlug: string;
  profileId: string;
  tenantId: string;
  initialName: string;
  initialSpecialty: string | null;
}

export default function OnboardingWizard({
  tenantSlug,
  profileId,
  tenantId: _tenantId,
  initialName,
  initialSpecialty,
}: OnboardingWizardProps) {
  const router = useRouter();
  const toast = useToast();
  const supabase = createClient();
  const reduce = useReducedMotion();

  const [currentStep, setCurrentStep] = useState(0);
  const [profileName, setProfileName] = useState(initialName);
  const [specialty, setSpecialty] = useState(initialSpecialty || '');
  const [submitting, setSubmitting] = useState(false);
  const stepRegion = useRef<HTMLDivElement>(null);

  useEffect(() => {
    stepRegion.current?.focus();
  }, [currentStep]);

  const saveProfile = useCallback(async (name: string, spec: string) => {
    const { error } = await supabase
      .from('profiles')
      .update({ full_name: name, specialty: spec, onboarding_completed: true })
      .eq('id', profileId);

    if (error) throw error;
  }, [supabase, profileId]);

  const handleProfileComplete = useCallback((name: string) => {
    setProfileName(name);
    setCurrentStep(1);
  }, []);

  const handleSpecialtyComplete = useCallback((spec: string) => {
    setSpecialty(spec);
    setCurrentStep(2);
  }, []);

  const handleTourComplete = useCallback(() => {
    setCurrentStep(3);
  }, []);

  const handleFirstCaseLater = useCallback(() => {
    setCurrentStep(4);
  }, []);

  const handleFirstCaseNow = useCallback(() => {
    // Redirect to new case page; onboarding will be finalized there
    router.push(`/${tenantSlug}/cases/new?onboarding=true`);
  }, [router, tenantSlug]);

  const handleSkipGoals = useCallback(async () => {
    setSubmitting(true);
    try {
      await saveProfile(profileName, specialty);
      toast.show('Onboarding complete! Welcome to Elogbook.', 'success');
      router.push(`/${tenantSlug}/dashboard`);
    } catch {
      toast.show('Failed to save profile. Please try again.', 'error');
    } finally {
      setSubmitting(false);
    }
  }, [saveProfile, profileName, specialty, toast, router, tenantSlug]);

  const handleSetGoals = useCallback(async () => {
    setSubmitting(true);
    try {
      await saveProfile(profileName, specialty);
      toast.show('Onboarding complete!', 'success');
      router.push(`/${tenantSlug}/goals`);
    } catch {
      toast.show('Failed to save profile. Please try again.', 'error');
    } finally {
      setSubmitting(false);
    }
  }, [saveProfile, profileName, specialty, toast, router, tenantSlug]);

  const motionProps = (key: string) => ({
    key,
    initial: reduce ? false : { opacity: 0, y: 12 },
    animate: { opacity: 1, y: 0 },
    exit: reduce ? undefined : { opacity: 0, y: -12 },
    transition: reduce ? { duration: 0 } : { duration: 0.24 },
  });

  return (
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
        aria-valuemax={STEPS.length}
        aria-valuenow={currentStep + 1}
        aria-label={`Step ${currentStep + 1} of ${STEPS.length}: ${STEPS[currentStep]}`}
      >
        {STEPS.map((label, i) => (
          <span
            key={label}
            className={'o-rail__seg' + (i <= currentStep ? ' o-rail__seg--done' : '')}
          />
        ))}
      </div>

      <div ref={stepRegion} tabIndex={-1} className="o-step-region">
      <AnimatePresence mode="wait">
        {currentStep === 0 && (
          <StepProfile
            key="step-profile"
            initialName={profileName}
            onComplete={handleProfileComplete}
          />
        )}
        {currentStep === 1 && (
          <StepSpecialty
            key="step-specialty"
            initialSpecialty={specialty}
            onComplete={handleSpecialtyComplete}
          />
        )}
        {currentStep === 2 && (
          <StepTour key="step-tour" onComplete={handleTourComplete} />
        )}
        {currentStep === 3 && (
          <motion.div {...motionProps('step-first-case')}>
            <div className="o-step">
              <div className="o-step__icon o-step__icon--success">
                <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v2.5h-2.5a.75.75 0 000 1.5h2.5v2.5a.75.75 0 001.5 0v-2.5h2.5a.75.75 0 000-1.5h-2.5v-2.5z" clipRule="evenodd" />
                </svg>
              </div>
              <h2 className="o-title">Log your first case</h2>
              <p className="o-lede">
                Start building your logbook by recording your first clinical case. Your specialty
                templates are ready to go.
              </p>
            </div>
            <div className="o-actions o-actions--center">
              <button
                type="button"
                onClick={handleFirstCaseNow}
                className="o-btn o-btn--primary"
              >
                Log first case
              </button>
              <button
                type="button"
                onClick={handleFirstCaseLater}
                className="o-btn o-btn--secondary"
              >
                Skip for now
              </button>
            </div>
          </motion.div>
        )}
        {currentStep === 4 && (
          <motion.div {...motionProps('step-goals')}>
            <div className="o-step">
              <div className="o-step__icon o-step__icon--quiet">
                <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path d="M10.362 1.093a.75.75 0 00-.724 0L2.523 5.018 10 9.143l7.477-4.125-7.115-3.925zM18 6.443l-7.25 4v8.25l6.862-3.786A.75.75 0 0018 14.25V6.443zm-8.75 12.25v-8.25l-7.25-4v7.807a.75.75 0 00.388.657l6.862 3.786z" />
                </svg>
              </div>
              <h2 className="o-title">Set your goals</h2>
              <p className="o-lede">
                Define program goals to track your progress. Set target case counts and deadlines
                for each specialty or procedure.
              </p>
            </div>
            <div className="o-actions o-actions--center">
              <button
                type="button"
                onClick={handleSetGoals}
                disabled={submitting}
                className="o-btn o-btn--primary"
              >
                {submitting ? 'Finalizing…' : 'Set up goals'}
              </button>
              <button
                type="button"
                onClick={handleSkipGoals}
                disabled={submitting}
                className="o-btn o-btn--secondary"
              >
                Skip and finish
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>
    </div>
  );
}
