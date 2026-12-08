'use client';

import { useState } from 'react';
import ErrorDisplay from '@/components/ErrorDisplay';
import { Spinner } from '@elogbook/shared/components/web';
import { createClient } from '@/lib/supabase/client';

interface AIInsightsPanelProps {
  tenantId: string;
  residentId: string;
}

export default function AIInsightsPanel({ tenantId, residentId }: AIInsightsPanelProps) {
  const [query, setQuery] = useState('');
  const [response, setResponse] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleAnalyze() {
    setError('');
    setResponse('');
    setLoading(true);

    try {
      const supabase = createClient();
      const { data, error: invokeError } = await supabase.functions.invoke('ai-insights', {
        body: {
          tenant_id: tenantId,
          resident_id: residentId,
          query: query.trim() || null,
        },
      });

      if (invokeError) {
        setError(invokeError.message ?? 'Failed to get AI insights');
        setLoading(false);
        return;
      }

      setResponse((data as { response?: string })?.response ?? 'No response received.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred');
    }

    setLoading(false);
  }

  return (
    <section className="dash-ai">
      <div className="dash-ai__head">
        <h2>AI Case Insights</h2>
      </div>

      {error && (
        <div className="mb-4">
          <ErrorDisplay message={error} />
        </div>
      )}

      <label htmlFor="ai-query" className="dash-ai__label">
        Ask a question about your cases (optional)
      </label>
      <textarea
        id="ai-query"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        rows={2}
        placeholder="e.g., What patterns do you see in my surgical cases?"
        className="dash-ai__input resize-none"
      />

      <button
        onClick={handleAnalyze}
        disabled={loading}
        className="dash-action"
      >
        {query.trim() ? 'Ask AI' : 'Analyze My Cases'}
      </button>

      {loading && (
        <div className="flex justify-center py-6">
          <Spinner size={20} />
        </div>
      )}

      {response && !loading && (
        <div className="dash-ai__result whitespace-pre-wrap">
          {response}
        </div>
      )}
    </section>
  );
}
