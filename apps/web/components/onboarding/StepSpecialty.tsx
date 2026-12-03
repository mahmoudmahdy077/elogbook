'use client';

import { useState, useEffect } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';

const COMMON_SPECIALTIES = [
  'Internal Medicine',
  'General Surgery',
  'Pediatrics',
  'Obstetrics & Gynecology',
  'Emergency Medicine',
  'Family Medicine',
  'Anesthesiology',
  'Radiology',
  'Pathology',
  'Psychiatry',
  'Neurology',
  'Orthopedic Surgery',
  'Ophthalmology',
  'Dermatology',
  'Urology',
  'Otolaryngology',
  'Cardiology',
  'Gastroenterology',
  'Pulmonology',
  'Nephrology',
  'Endocrinology',
  'Rheumatology',
  'Oncology',
  'Infectious Disease',
  'Critical Care',
  'Neonatology',
  'Sports Medicine',
  'Physical Medicine & Rehabilitation',
  'Other',
];

interface StepSpecialtyProps {
  initialSpecialty: string | null;
  onComplete: (specialty: string) => void;
}

export default function StepSpecialty({ initialSpecialty, onComplete }: StepSpecialtyProps) {
  const [selected, setSelected] = useState(initialSpecialty || '');
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const [customSpecialties, setCustomSpecialties] = useState<string[]>([]);
  const supabase = createClient();
  const reduce = useReducedMotion();

  useEffect(() => {
    // Fetch any custom specialties already used in this tenant for suggestions
    supabase
      .from('case_templates')
      .select('specialty')
      .not('specialty', 'is', null)
      .then(({ data }: { data: { specialty: string }[] | null }) => {
        if (data) {
          const seen = new Set<string>();
          const extra: string[] = [];
          for (const row of data) {
            if (row.specialty && !COMMON_SPECIALTIES.includes(row.specialty) && !seen.has(row.specialty)) {
              seen.add(row.specialty);
              extra.push(row.specialty);
            }
          }
          setCustomSpecialties(extra);
        }
      });
  }, [supabase]);

  const handleSubmit = () => {
    const value = selected === 'Other' ? custom.trim() : selected;
    if (!value) {
      setError('Please select or enter your specialty.');
      return;
    }
    setError('');
    onComplete(value);
  };

  const allSpecialties = [...COMMON_SPECIALTIES, ...customSpecialties.filter((s) => !COMMON_SPECIALTIES.includes(s))];

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? undefined : { opacity: 0, y: -12 }}
      transition={reduce ? { duration: 0 } : { duration: 0.24 }}
    >
      <div className="o-step">
        <div className="o-step__icon o-step__icon--accent">
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fillRule="evenodd" d="M6.267 3.455a3.066 3.066 0 001.745-.723 3.066 3.066 0 013.976 0 3.066 3.066 0 001.745.723 3.066 3.066 0 012.812 2.812c.051.643.304 1.254.723 1.745a3.066 3.066 0 010 3.976 3.066 3.066 0 00-.723 1.745 3.066 3.066 0 01-2.812 2.812 3.066 3.066 0 00-1.745.723 3.066 3.066 0 01-3.976 0 3.066 3.066 0 00-1.745-.723 3.066 3.066 0 01-2.812-2.812 3.066 3.066 0 00-.723-1.745 3.066 3.066 0 010-3.976 3.066 3.066 0 00.723-1.745 3.066 3.066 0 012.812-2.812zm7.44 5.252a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
          </svg>
        </div>
        <h2 className="o-title">What&apos;s your specialty?</h2>
        <p className="o-lede">
          Select your primary clinical specialty. This helps us tailor the case templates and milestones for you.
        </p>
      </div>

      <div className="o-form">
        <div className="o-choices">
          {allSpecialties.map((spec) => (
            <button
              key={spec}
              type="button"
              onClick={() => { setSelected(spec); setError(''); setCustom(''); }}
              className={'o-choice' + (selected === spec ? ' o-choice--selected' : '')}
              aria-pressed={selected === spec}
            >
              {spec}
            </button>
          ))}
        </div>

        {selected === 'Other' && (
          <div className="o-field">
            <label htmlFor="custom-specialty">Enter your specialty</label>
            <input
              id="custom-specialty"
              type="text"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="e.g., Interventional Cardiology"
              className="o-input"
              autoFocus
            />
          </div>
        )}

        {error && (
          <p role="alert" className="o-note o-note--error">{error}</p>
        )}

        <div className="o-actions o-actions--split">
          <span />
          <button
            type="button"
            onClick={handleSubmit}
            className="o-btn o-btn--primary"
            disabled={!selected && !custom}
          >
            Continue
          </button>
        </div>
      </div>
    </motion.div>
  );
}
