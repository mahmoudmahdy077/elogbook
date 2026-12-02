'use client';

import { useState } from 'react';

/**
 * Registration link with its copy control. The invites page is a Server
 * Component, so the copy handler has to live in its own client component;
 * an onClick written in the page itself throws in the RSC renderer and the
 * whole page falls back to the error boundary.
 */
export default function RegistrationLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="ap-copy">
      <div className="ap-field">
        <label htmlFor="ap-registration-link" className="ap-label ap-visually-hidden">Registration link</label>
        <div className="ap-copy-row">
          <input
            id="ap-registration-link"
            type="text"
            value={link}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
            className="ap-input ap-input--mono"
          />
          <button type="button" onClick={copy} className="ap-btn ap-btn--secondary">
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      </div>
      <p className="ap-hint" role="status" aria-live="polite">
        {copied
          ? 'Registration link copied to the clipboard.'
          : 'Anyone with this link can register into this institution.'}
      </p>
    </div>
  );
}
