'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { createClient } from '@/lib/supabase/client';
import { caseEntrySchema, GLOBAL_TENANT_ID, type AccreditationMapping } from '@elogbook/shared';
import { useToast } from '@/components/Toast';
import ErrorDisplay from '@/components/ErrorDisplay';
import { sortTemplates, type TemplateWithMeta } from '@elogbook/shared';

import StepIndicator from '@/components/case-form/StepIndicator';
import TemplateStep from '@/components/case-form/TemplateStep';
import PatientInfoStep from '@/components/case-form/PatientInfoStep';
import CaseDetailsStep from '@/components/case-form/CaseDetailsStep';
import ReviewStep from '@/components/case-form/ReviewStep';
import ConfirmDialog from '@/components/case-form/ConfirmDialog';

export interface FormSetters {
  setSelectedTemplateId: (v: string) => void;
  setIsDeidentified: (v: boolean) => void;
  setPatientMrn: (v: string) => void;
  setPatientDob: (v: string) => void;
  setPatientAgeYears: (v: string) => void;
  setCaseDate: (v: string) => void;
  setFieldValues: (v: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>)) => void;
  setAccreditationMappings: (v: AccreditationMapping[]) => void;
}

export function hydrateDuplicateCase(sourceCase: Record<string, unknown>, setters: FormSetters): void {
  setters.setSelectedTemplateId(sourceCase.template_id as string);
  setters.setIsDeidentified(sourceCase.is_deidentified as boolean);
  setters.setPatientMrn('');
  setters.setPatientDob('');
  setters.setPatientAgeYears(sourceCase.patient_age_years != null ? String(sourceCase.patient_age_years) : '');
  setters.setCaseDate(new Date().toISOString().slice(0, 10));
  setters.setFieldValues((sourceCase.field_values as Record<string, unknown>) || {});
  setters.setAccreditationMappings((sourceCase.accreditation_mappings as AccreditationMapping[]) || []);
}

interface CaseFormProps {
  tenantId: string;
  tenantSlug: string;
  initialStatus: string;
  duplicateCaseId?: string;
  lastEntry?: boolean;
}

const STEPS = ['Template', 'Patient Info', 'Case Details', 'Review'];

const stepVariants = {
  enter: { opacity: 0, x: 24 },
  center: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -24 },
};

export default function CaseForm({ tenantId, tenantSlug, initialStatus, duplicateCaseId, lastEntry }: CaseFormProps) {
  const router = useRouter();
  const [supabase] = useState(() => createClient());

  const [step, setStep] = useState(0);
  const [templates, setTemplates] = useState<TemplateWithMeta[]>([]);
  const [templateSearch, setTemplateSearch] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());

  const [isDeidentified, setIsDeidentified] = useState(true);
  // SECURITY: patientMrn and patientDob are PHI. They MUST NOT be persisted to
  // localStorage, sessionStorage, or any other client-side storage. They live
  // only in React state and are written to the server on save/submit.
  const [patientMrn, setPatientMrn] = useState('');
  const [patientDob, setPatientDob] = useState('');
  const [patientAgeYears, setPatientAgeYears] = useState('');
  const [caseDate, setCaseDate] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, unknown>>({});
  const [accreditationMappings, setAccreditationMappings] = useState<AccreditationMapping[]>([]);

  const handleIsDeidentifiedChange = (value: boolean) => {
    if (isDeidentified && !value) {
      const confirmed = window.confirm("You're about to store patient PHI. Continue?");
      if (!confirmed) return;
    }
    setIsDeidentified(value);
  };

  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submittedCaseId, setSubmittedCaseId] = useState<string | null>(null);
  const toast = useToast();
  const reduceMotion = useReducedMotion();

  const selectedTemplate = templates.find(t => t.id === selectedTemplateId);

  useEffect(() => {
    let cancelled = false;

    async function loadAllData() {
      const searchPattern = `%${templateSearch}%`;
      // Perf: single template query (tenant+global via IN) + parallel user fetch to reduce waterfall
      const [templatesRes, { data: { user } }] = await Promise.all([
        supabase.from('case_templates').select('id, name, specialty, fields').in('tenant_id', [tenantId, GLOBAL_TENANT_ID]).ilike('name', searchPattern).limit(30),
        supabase.auth.getUser(),
      ]);
      if (cancelled) return;

      if (templatesRes.error) {
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        const msg = isOffline || /network|fetch|Failed to fetch/i.test(templatesRes.error.message)
          ? 'You appear to be offline — templates will load when you reconnect. Your last entries are cached.'
          : templatesRes.error.message;
        console.error('[CaseForm] Templates error:', templatesRes.error);
        setErrors([msg]);
        return;
      }
      const allTemplates = (templatesRes.data || []) as unknown as import('@elogbook/shared').CaseTemplate[];

      let favIds = new Set<string>();
      let personalCounts = new Map<string, number>();
      let tenantCounts = new Map<string, number>();

      if (user) {
        const [favResult, profileResult] = await Promise.allSettled([
          supabase.from('template_favorites').select('template_id').eq('user_id', user.id),
          supabase.from('profiles').select('id').eq('user_id', user.id).single(),
        ]);
        if (cancelled) return;

        if (favResult.status === 'fulfilled' && favResult.value.data) {
          favIds = new Set(favResult.value.data.map((r: { template_id: string }) => r.template_id));
        }

        if (profileResult.status === 'fulfilled' && profileResult.value.data) {
          const profileId = (profileResult.value.data as { id: string }).id;
          const { data: countsData } = await supabase.rpc('get_template_usage_counts', { p_tenant_id: tenantId, p_resident_id: profileId });
          if (countsData) {
            personalCounts = new Map(countsData.map((r: { template_id: string; personal_count: number; tenant_count: number }) => [r.template_id, r.personal_count]));
            tenantCounts = new Map(countsData.map((r: { template_id: string; personal_count: number; tenant_count: number }) => [r.template_id, r.tenant_count]));
          }
        }
      }

      if (cancelled) return;
      setFavoriteIds(favIds);
      const sorted = sortTemplates(allTemplates, favIds, personalCounts, tenantCounts);
      setTemplates(sorted);
    }

    loadAllData();
    return () => { cancelled = true; };
  }, [tenantId, templateSearch, supabase]);

  const toggleFavorite = useCallback(async (templateId: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    if (favoriteIds.has(templateId)) {
      const { error } = await supabase
        .from('template_favorites')
        .delete()
        .eq('user_id', user.id)
        .eq('template_id', templateId);
      if (error) { setErrors([error.message]); return; }
      setFavoriteIds((prev) => { const next = new Set(prev); next.delete(templateId); return next; });
      setTemplates((prev) => prev.map((t) => t.id === templateId ? { ...t, is_favorite: false } : t));
    } else {
      const { error } = await supabase
        .from('template_favorites')
        .insert({ user_id: user.id, template_id: templateId });
      if (error) { setErrors([error.message]); return; }
      setFavoriteIds((prev) => { const next = new Set(prev); next.add(templateId); return next; });
      setTemplates((prev) => prev.map((t) => t.id === templateId ? { ...t, is_favorite: true } : t));
    }
  }, [supabase, favoriteIds]);

  useEffect(() => {
    if (!duplicateCaseId && !lastEntry) return;

    async function loadSourceCase() {
      let sourceCase: Record<string, unknown> | null = null;

      if (duplicateCaseId) {
        const { data, error } = await supabase
          .from('case_entries')
          .select('template_id, is_deidentified, patient_age_years, field_values, accreditation_mappings')
          .eq('id', duplicateCaseId)
          .is('deleted_at', null)
          .single();
        if (error || !data) {
          if (error) {
            const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
            const msg = isOffline || /network|fetch|Failed to fetch/i.test(error.message)
              ? 'You appear to be offline — cannot duplicate case right now. Your last entry will be available when you reconnect.'
              : error.message;
            setErrors([msg]);
          }
          return;
        }
        sourceCase = data as unknown as Record<string, unknown>;
      } else if (lastEntry) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { data: profile } = await supabase
          .from('profiles')
          .select('id')
          .eq('user_id', user.id)
          .single();
        if (!profile) return;

        const { data, error } = await supabase
          .from('case_entries')
          .select('template_id, is_deidentified, patient_age_years, field_values, accreditation_mappings')
          .eq('resident_id', profile.id)
          .in('status', ['pending', 'approved'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error || !data) return;
        sourceCase = data as unknown as Record<string, unknown>;
      }

      if (!sourceCase) return;

      hydrateDuplicateCase(sourceCase, {
        setSelectedTemplateId,
        setIsDeidentified,
        setPatientMrn,
        setPatientDob,
        setPatientAgeYears,
        setCaseDate,
        setFieldValues,
        setAccreditationMappings,
      });
    }

    loadSourceCase();
  }, [duplicateCaseId, lastEntry, supabase]);

  interface TemplateField {
    key?: string;
    name?: string;
    label: string;
    type: string;
    options?: string[];
    required?: boolean;
  }

  function getFieldKey(f: TemplateField): string {
    return f.key || f.name || '';
  }

  function handleFieldChange(key: string, value: unknown) {
    setFieldValues(prev => ({ ...prev, [key]: value }));
  }

  const canProceed = useCallback((stepIndex: number): boolean => {
    switch (stepIndex) {
      case 0: return !!selectedTemplateId;
      case 1:
        return isDeidentified
          ? patientAgeYears.trim() !== '' && !isNaN(Number(patientAgeYears))
          : patientMrn.trim() !== '' && patientDob.trim() !== '';
      case 2: return caseDate.trim() !== '';
      default: return true;
    }
  }, [selectedTemplateId, isDeidentified, patientAgeYears, patientMrn, patientDob, caseDate]);

  function handleNext() {
    if (step < STEPS.length - 1 && canProceed(step)) {
      setErrors([]);
      setStep(prev => prev + 1);
    }
  }

  function handleBack() {
    if (step > 0) { setErrors([]); setStep(prev => prev - 1); }
  }

  async function handleSaveDraft() {
    setErrors([]);
    setSavingDraft(true);
    // Get resident profile ID
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setErrors(['Not authenticated.']); setSavingDraft(false); return; }
    const { data: profile } = await supabase.from('profiles').select('id').eq('user_id', user.id).single();
    if (!profile) { setErrors(['Profile not found.']); setSavingDraft(false); return; }
    
    const insertData: Record<string, unknown> = {
      tenant_id: tenantId,
      resident_id: profile.id,
      template_id: selectedTemplateId,
      case_date: caseDate || new Date().toISOString().split('T')[0],
      field_values: fieldValues,
      // Save Draft always writes a draft. It used to reuse initialStatus, so
      // "Save draft" submitted a resident case for approval (or pre-approved
      // a supervisor's case) and the draft was never editable.
      status: 'draft',
      accreditation_mappings: accreditationMappings,
      is_deidentified: isDeidentified,
    };
    if (isDeidentified) {
      const mrnForHash = patientMrn || `temp-${Date.now()}`;
      const { data: hash, error: hashError } = await supabase.rpc('hash_patient_mrn', {
        p_mrn: mrnForHash,
        p_tenant_id: tenantId,
      });
      if (hashError) {
        setErrors(['Failed to generate patient hash. Please try again.']);
        setSavingDraft(false);
        return;
      }
      insertData.patient_mrn = null;
      insertData.patient_dob = null;
      insertData.patient_age_years = Number(patientAgeYears) || null;
      insertData.patient_hash = hash || '';
    } else {
      insertData.patient_mrn = patientMrn || null;
      insertData.patient_dob = patientDob || null;
      insertData.patient_age_years = null;
      insertData.patient_hash = null;
    }
    const { error } = await supabase.from('case_entries').insert(insertData);
    if (error) {
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const offline = isOffline || /network|fetch|Failed to fetch|Load failed|offline/i.test(error.message);
      setErrors([offline ? 'You appear to be offline. Nothing was saved — reconnect and try again.' : error.message]);
      setSavingDraft(false);
      return;
    }
    toast.show('Draft saved — you can continue editing from My Cases', 'success');
    router.push(`/${tenantSlug}/cases`);
  }

  async function handleSubmit() {
    setErrors([]);
    const parsedAge = Number(patientAgeYears);
    const payload: Record<string, unknown> = isDeidentified
      ? { template_id: selectedTemplateId, patient_age_years: parsedAge, patient_hash: '', case_date: caseDate, field_values: fieldValues, accreditation_mappings: accreditationMappings, is_deidentified: true as const }
      : { template_id: selectedTemplateId, patient_mrn: patientMrn, patient_dob: patientDob, case_date: caseDate, field_values: fieldValues, accreditation_mappings: accreditationMappings, is_deidentified: false as const };
    const result = caseEntrySchema.safeParse(payload);
    if (!result.success) { setErrors(result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`)); return; }
    setLoading(true);
    // Get resident profile ID
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setErrors(['Not authenticated.']); setLoading(false); return; }
    const { data: profile } = await supabase.from('profiles').select('id').eq('user_id', user.id).single();
    if (!profile) { setErrors(['Profile not found.']); setLoading(false); return; }
    
    const insertData: Record<string, unknown> = {
      tenant_id: tenantId, resident_id: profile.id, template_id: selectedTemplateId, case_date: caseDate, field_values: fieldValues,
      // Loop 7: institution residents insert a draft; pending is produced by
      // submit_case below (subscription check, approval rows, webhook, push).
      // Individual tenants are auto-approved by submit_case as well.
      status: initialStatus === 'pending' ? 'draft' : initialStatus,
      accreditation_mappings: accreditationMappings, is_deidentified: isDeidentified,
    };
    if (isDeidentified) {
      const mrnForHash = patientMrn || `temp-${Date.now()}`;
      const { data: hash, error: hashError } = await supabase.rpc('hash_patient_mrn', {
        p_mrn: mrnForHash,
        p_tenant_id: tenantId,
      });
      if (hashError) {
        setErrors(['Failed to generate patient hash. Please try again.']);
        setLoading(false);
        return;
      }
      insertData.patient_mrn = null; insertData.patient_dob = null; insertData.patient_age_years = parsedAge; insertData.patient_hash = hash || '';
    } else {
      insertData.patient_mrn = patientMrn; insertData.patient_dob = patientDob; insertData.patient_age_years = null; insertData.patient_hash = null;
    }
    const { data: inserted, error } = await supabase.from('case_entries').insert(insertData).select('id').single();
    if (error) {
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const offline = isOffline || /network|fetch|Failed to fetch|Load failed|offline/i.test(error.message);
      setErrors([offline ? 'You appear to be offline. Nothing was saved — reconnect and try again.' : error.message]);
      setLoading(false);
      return;
    }
    setSubmittedCaseId((inserted as { id: string })?.id || null);
    // Loop 7: a resident's case is a draft until submit_case runs. Call the
    // shared submit route so the approval rows, webhook and push fire; if it
    // fails the case stays saved as a draft and the message says so.
    if (initialStatus === 'pending' && (inserted as { id?: string })?.id) {
      try {
        const res = await fetch(`/${tenantSlug}/cases/${(inserted as { id: string }).id}/submit`, { method: 'POST' });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setErrors([`Case saved as a draft, but submission failed (${body.error ?? res.status}). Open My Cases to submit it.`]);
        }
      } catch {
        setErrors(['Case saved as a draft, but the submission request failed. Open My Cases to submit it.']);
      }
    }
    setSubmitted(true);
    setLoading(false);
    setConfirmSubmit(false);
    toast.show('Case logged successfully', 'success');
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (confirmSubmit) { if (e.key === 'Escape') setConfirmSubmit(false); return; }
      if (submitted) {
        if (e.key === 'Enter') {
          e.preventDefault();
          setSubmitted(false); setSubmittedCaseId(null); setStep(0); setSelectedTemplateId('');
          setFieldValues({}); setIsDeidentified(true); setPatientMrn(''); setPatientDob('');
          setPatientAgeYears(''); setCaseDate(''); setAccreditationMappings([]); setErrors([]);
        }
        return;
      }
      const target = e.target as HTMLElement;
      // Only the text fields own Enter. Intercepting it globally stopped
      // Enter from activating Back / Save draft / links / selects (2.1.1).
      const isTextArea = target.tagName === 'TEXTAREA';
      const isButton = target.closest('button, a, [role="button"]') !== null;
      const isTextInput =
        target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable;
      if (e.key === 'Enter' && !e.shiftKey && !isTextArea && !isButton && isTextInput) {
        e.preventDefault();
        if (step < STEPS.length - 1 && canProceed(step)) { setErrors([]); setStep(prev => prev + 1); }
        else if (step === STEPS.length - 1) setConfirmSubmit(true);
      }
      if (e.key === 'Escape' && step > 0) { setErrors([]); setStep(prev => prev - 1); }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [step, confirmSubmit, submitted, canProceed]);

  return (
    <div className="glass-panel p-6">
      {!submitted && <StepIndicator currentStep={step} steps={STEPS} />}

      {errors.length > 0 && (
        <div className="mb-4">
          {errors.map((err, i) => <ErrorDisplay key={i} message={err} />)}
        </div>
      )}

      {submitted ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.3, ease: 'easeOut' }}
          className="text-center py-8 space-y-5"
        >
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-success-50 border border-success/20">
            <svg className="w-8 h-8 text-fg-approved" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd" />
            </svg>
          </div>
          <div>
            <h3 className="text-xl font-semibold text-text-primary tracking-[-0.03em] font-sans mb-1">
              Case Logged Successfully
            </h3>
            <p className="text-sm text-text-muted">
              Your case has been saved and is now visible in your logbook.
            </p>
          </div>
          <div className="flex items-center justify-center gap-3 pt-2">
            {submittedCaseId && (
              <a
                href={`/${tenantSlug}/cases/${submittedCaseId}`}
                className="rounded-full bg-default-100 text-text-secondary px-4 py-2.5 text-sm font-medium hover:bg-default-200 transition-colors"
              >
                View Case
              </a>
            )}
            <a
              href={`/${tenantSlug}/cases`}
              className="rounded-full bg-primary text-white px-4 py-2.5 text-sm font-medium hover:opacity-90 transition-opacity"
            >
              Go to My Cases
            </a>
          </div>
          <p className="text-xs text-text-muted pt-2">
            Press{' '}
            <kbd className="px-1.5 py-0.5 rounded-md bg-default-100 border border-border text-xs text-text-secondary font-mono">
              Enter
            </kbd>{' '}
            to log another case
          </p>
        </motion.div>
      ) : (
        <>
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              variants={stepVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={reduceMotion ? { duration: 0 } : { duration: 0.2, ease: 'easeInOut' }}
            >
              {step === 0 && (
                <>
                  {!duplicateCaseId && !lastEntry && (
                    <div className="mb-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() => router.push(`/${tenantSlug}/cases/new?repeatLast=true`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary/10 text-fg-primary text-xs font-medium hover:bg-primary/20 transition-colors"
                        aria-label="Log same as last entry"
                      >
                        ↻ Log same as last
                      </button>
                    </div>
                  )}
                  <TemplateStep
                    templates={templates}
                    selectedTemplateId={selectedTemplateId}
                    onSelect={(id) => { setSelectedTemplateId(id); setFieldValues({}); }}
                    onToggleFavorite={toggleFavorite}
                    onSearch={setTemplateSearch}
                  />
                </>
              )}
              {step === 1 && (
                <PatientInfoStep
                  isDeidentified={isDeidentified}
                  patientMrn={patientMrn}
                  patientDob={patientDob}
                  patientAgeYears={patientAgeYears}
                  onIsDeidentifiedChange={handleIsDeidentifiedChange}
                  onMrnChange={setPatientMrn}
                  onDobChange={setPatientDob}
                  onAgeChange={setPatientAgeYears}
                />
              )}
              {step === 2 && (
                <CaseDetailsStep
                  template={selectedTemplate}
                  fieldValues={fieldValues}
                  caseDate={caseDate}
                  onCaseDateChange={setCaseDate}
                  onFieldChange={handleFieldChange}
                  getFieldKey={getFieldKey}
                />
              )}
              {step === 3 && (
                <ReviewStep
                  template={selectedTemplate}
                  isDeidentified={isDeidentified}
                  patientMrn={patientMrn}
                  patientDob={patientDob}
                  patientAgeYears={patientAgeYears}
                  fieldValues={fieldValues}
                  caseDate={caseDate}
                  getFieldKey={getFieldKey}
                />
              )}
            </motion.div>
          </AnimatePresence>

          {/* Navigation */}
          <div className="flex justify-between mt-6 pt-4 border-t border-border">
            <button
              type="button"
              onClick={handleBack}
              disabled={step === 0}
              className="rounded-full bg-default-100 text-text-secondary px-4 py-2.5 text-sm font-medium hover:bg-default-200 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              Back
            </button>
            <div className="flex gap-3">
              {step >= 2 && selectedTemplateId && !submitted && (
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={savingDraft}
                  className="rounded-full bg-default-100 text-text-secondary px-4 py-2.5 text-sm font-medium hover:bg-default-200 transition-colors disabled:opacity-50"
                >
                  {savingDraft ? 'Saving...' : 'Save Draft'}
                </button>
              )}
              {step < STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={!canProceed(step)}
                  className="rounded-full bg-primary text-white px-4 py-2.5 text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  Continue
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmSubmit(true)}
                  disabled={loading}
                  className="rounded-full bg-primary text-white px-4 py-2.5 text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {loading ? 'Submitting...' : 'Submit Case'}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        isOpen={confirmSubmit}
        isDeidentified={isDeidentified}
        caseDate={caseDate}
        template={selectedTemplate}
        loading={loading}
        onConfirm={handleSubmit}
        onCancel={() => setConfirmSubmit(false)}
      />
    </div>
  );
}
