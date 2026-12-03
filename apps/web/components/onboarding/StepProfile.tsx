'use client';

import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface StepProfileProps {
  initialName: string;
  onComplete: (name: string) => void;
}

export default function StepProfile({ initialName, onComplete }: StepProfileProps) {
  const [name, setName] = useState(initialName || '');
  const [error, setError] = useState('');
  const reduce = useReducedMotion();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Please enter your full name.');
      return;
    }
    if (trimmed.length < 2) {
      setError('Name must be at least 2 characters.');
      return;
    }
    setError('');
    onComplete(trimmed);
  };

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
            <path d="M10 8a3 3 0 100-6 3 3 0 000 6zM3.465 14.493a1.23 1.23 0 00.41 1.412A9.957 9.957 0 0010 18c2.31 0 4.438-.784 6.131-2.1.43-.333.604-.903.408-1.41a7.002 7.002 0 00-13.074.003z" />
          </svg>
        </div>
        <h2 className="o-title">Welcome to Elogbook</h2>
        <p className="o-lede">
          Let&apos;s get started. Please confirm your name so we can set up your profile correctly.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="o-form">
        <div className="o-field">
          <label htmlFor="full-name">Full name</label>
          <input
            id="full-name"
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setError(''); }}
            placeholder="Dr. Jane Smith"
            className="o-input"
            autoFocus
          />
          {error && (
            <p role="alert" className="o-note o-note--error">{error}</p>
          )}
        </div>

        <div className="o-actions o-actions--split">
          <span />
          <button type="submit" className="o-btn o-btn--primary">
            Continue
          </button>
        </div>
      </form>
    </motion.div>
  );
}
