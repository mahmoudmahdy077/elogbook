'use client';

import type { ReactNode } from 'react';

export interface AuthFieldProps {
  id: string;
  label: string;
  type?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
  inputMode?: 'text' | 'email' | 'numeric' | 'tel';
  pattern?: string;
  minLength?: number;
  autoFocus?: boolean;
  /** A control drawn inside the field's right edge (the password reveal). */
  rightElement?: ReactNode;
}

/**
 * Label and input for the signed-out pages. Keeps the ids, autocomplete hints and
 * required flags the forms always had; the classes come from auth.css.
 */
export default function AuthField({
  id,
  label,
  type = 'text',
  value,
  onChange,
  placeholder,
  autoComplete,
  required,
  inputMode,
  pattern,
  minLength,
  autoFocus,
  rightElement,
}: AuthFieldProps) {
  return (
    <div className="auth-field">
      <label htmlFor={id} className="auth-label">
        {label}
      </label>
      <div className="auth-input-wrap">
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          required={required}
          inputMode={inputMode}
          pattern={pattern}
          minLength={minLength}
          autoFocus={autoFocus}
          className={rightElement ? 'auth-input auth-input--reveal' : 'auth-input'}
        />
        {rightElement}
      </div>
    </div>
  );
}
