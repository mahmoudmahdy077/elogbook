'use client';
import { ErrorFallback } from '@/components/ErrorFallback';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="br-page">
      <ErrorFallback title="Billing could not load" description={error.message || 'Please try again.'} />
      <div>
        <button type="button" className="br-btn br-btn--secondary" onClick={reset}>
          Try again
        </button>
      </div>
    </div>
  );
}
