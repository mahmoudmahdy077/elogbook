'use client';

import { useState, useEffect } from 'react';
import { TemplateWithMeta } from '@elogbook/shared';
import HelpPopover from '@/components/HelpPopover';

interface TemplateStepProps {
  loading?: boolean;
  templates: TemplateWithMeta[];
  selectedTemplateId: string;
  onSelect: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onSearch: (q: string) => void;
}

export default function TemplateStep({
  loading = false,
  templates,
  selectedTemplateId,
  onSelect,
  onToggleFavorite,
  onSearch,
}: TemplateStepProps) {
  const [searchInput, setSearchInput] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => onSearch(searchInput), 200);
    return () => clearTimeout(timer);
  }, [searchInput, onSearch]);
  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-live="polite">
        <h3 className="text-lg font-semibold text-text-primary tracking-[-0.02em] font-sans">
          Select Case Template
        </h3>
        <div className="cf-templates" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div className="cf-template" key={`tpl-skel-${i}`}>
              <span className="cf-template__main">
                <span className="case-skel" style={{ width: 240, height: 14 }} />
                <span className="case-skel" style={{ width: 140, height: 11 }} />
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (templates.length === 0) {
    return (
      <div className="space-y-4">
        <h3 className="text-lg font-semibold text-text-primary tracking-[-0.02em] font-sans">
          Select Case Template
        </h3>
        <p className="text-sm text-text-muted">
          No templates available yet. Your programme director sets the templates for your institution, so ask them to add one or check again after they do.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h3 className="text-lg font-semibold text-text-primary tracking-[-0.02em] font-sans">
          Select Case Template
        </h3>
        <HelpPopover>
          <p className="mb-2">
            <strong>Templates</strong> define the fields you need to fill out for a particular type of clinical case.
          </p>
          <p className="mb-2">
            Templates are organized by <strong>specialty</strong> and <strong>case type</strong>.
          </p>
          <p>
            Your program director sets up templates that match your accreditation framework.
          </p>
        </HelpPopover>
      </div>
      <p className="text-sm text-text-muted">
        Choose a template for your logbook entry. Star your favorites for quick access.
      </p>
      <input
        type="text"
        aria-label="Search templates"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Search templates..."
        className="cf-search"
      />
      <div className="cf-templates">
        {templates.map((t) => {
          const isSelected = t.id === selectedTemplateId;
          return (
            <div
              key={t.id}
              className="cf-template"
              data-selected={isSelected ? 'true' : 'false'}
              onClick={() => onSelect(t.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect(t.id); }}
              aria-label={`${t.specialty}, ${t.name} template`}
              aria-pressed={isSelected}
            >
              <span className="cf-template__main">
                <span className="cf-template__name">{t.name}</span>
                <span className="cf-template__meta">
                  {t.specialty}
                  {', '}
                  {t.fields.length} field{t.fields.length !== 1 ? 's' : ''}
                  {t.usage_count > 0 && `, ${t.usage_count} used`}
                </span>
              </span>
              <button
                onClick={(e) => { e.stopPropagation(); onToggleFavorite(t.id); }}
                className="cf-star"
                data-on={t.is_favorite ? 'true' : 'false'}
                aria-label={t.is_favorite ? 'Remove from favorites' : 'Add to favorites'}
                type="button"
              >
                {t.is_favorite ? '★' : '☆'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
