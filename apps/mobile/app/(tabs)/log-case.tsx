import { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Switch,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { syncService } from '../../lib/sync';
import { saveDraft, loadDraft, clearDraft, clearLegacyPlaintextDraft } from '../../lib/draft-store';

import { useHaptics } from '../../lib/haptics';
import { buildCasePayload } from '../../lib/case-payload';
import { submitSavedCase } from '../../lib/mobile-api';
import { correctionStatusForEdit } from '../../lib/case-status';
import { submitCase } from '../../lib/case-submit';
import { bestKnownCapability } from '../../lib/session';
import { caseEntrySchema, sortTemplates } from '@elogbook/shared';
import type { CaseTemplate, TemplateField, TemplateWithMeta } from '@elogbook/shared';
import { clinicalTokens, toLocalDateISO } from '@elogbook/shared';
import { DateField } from '../../components/DateField';
import ScreenWrapper from '../../components/ScreenWrapper';
import { useTheme } from '../../lib/theme';
import { paletteFor } from '../../lib/ui/screen-theme';

const SPECIALTY_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  surgery: 'cut',
  radiology: 'radio',
  emergency: 'flash',
  internal: 'heart',
  cardiology: 'heart',
  neurology: 'medkit',
  orthopedics: 'body',
  pediatrics: 'happy',
  psychiatry: 'chatbubbles',
  custom: 'flask',
};

function getSpecialtyIcon(specialty: string): keyof typeof Ionicons.glyphMap {
  return SPECIALTY_ICONS[specialty.toLowerCase()] ?? 'flask';
}

export default function LogCaseScreen() {
  const { editCaseId, duplicateCaseId, repeatLastEntry } = useLocalSearchParams<{ editCaseId?: string; duplicateCaseId?: string; repeatLastEntry?: string }>();
  const [templates, setTemplates] = useState<CaseTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<CaseTemplate | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const templatesRef = useRef(templates);
  templatesRef.current = templates;
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const isSubmitting = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [confirmationSuccess, setConfirmationSuccess] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);
  const confirmationTypeRef = useRef<'offline' | 'submitted' | null>(null);

  const [isDeidentified, setIsDeidentified] = useState(true);
  const [patientMrn, setPatientMrn] = useState('');
  const [patientDob, setPatientDob] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [caseDate, setCaseDate] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  // Status of the row being edited, so a rejected correction can be saved
  // back to draft before submit.
  const [editCaseStatus, setEditCaseStatus] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState(syncService.getStatus());

  // M2: encrypted, versioned, context-scoped autosave (no plaintext PHI at rest).
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        await saveDraft({
          selectedTemplateId,
          patientMrn,
          patientDob,
          fieldValues,
          isDeidentified,
          step,
        });
      } catch { /* storage limit */ }
    }, 1500);
    return () => clearTimeout(timer);
  // Auto-save effect — step intentionally omitted to avoid saving on every step change
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTemplateId, patientMrn, patientDob, fieldValues, isDeidentified]);

  const haptics = useHaptics();

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setFetchError(false);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) { setLoading(false); return; }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, tenant_id')
      .eq('user_id', user.id)
      .single();

    if (!profile) { setLoading(false); return; }

    const { data, error } = await supabase
      .from('case_templates')
      .select('id,name,specialty,fields,required_fields')
      .eq('tenant_id', profile.tenant_id)
      .limit(100);

    if (error) { setFetchError(true); setLoading(false); return; }
    if (data) {
      const allTemplates = data as unknown as CaseTemplate[];
      let favIds = new Set<string>();
      let personalCounts = new Map<string, number>();

      const { data: favData } = await supabase
        .from('template_favorites')
        .select('template_id')
        .eq('user_id', user.id);
      if (favData) {
        favIds = new Set(favData.map((r: { template_id: string }) => r.template_id));
      }

      const { data: personalData } = await supabase
        .from('case_entries')
        .select('template_id')
        .eq('resident_id', profile.id)
        .is('deleted_at', null)
        // R2 bound: favorite sorting needs history depth, not full history.
        .limit(1000);
      if (personalData) {
        personalCounts = new Map(
          Array.from(
            personalData.reduce((acc: Map<string, number>, r: { template_id: string }) => {
              acc.set(r.template_id, (acc.get(r.template_id) ?? 0) + 1);
              return acc;
            }, new Map<string, number>())
          )
        );
      }

      setFavoriteIds(favIds);
      const sorted = sortTemplates(allTemplates, favIds, personalCounts, new Map());
      setTemplates(sorted as unknown as CaseTemplate[]);

      const autoSelectId = editCaseId || duplicateCaseId || String(repeatLastEntry) === 'true' ? selectedTemplateId : null;
      if (autoSelectId) {
        const t = sorted.find((x) => x.id === autoSelectId);
        if (t) setSelectedTemplate(t);
      }
    }
    setLoading(false);
  }, [editCaseId, duplicateCaseId, repeatLastEntry, selectedTemplateId]);

  useFocusEffect(useCallback(() => {
    loadTemplates();
  }, [loadTemplates]));

  // When the route is opened with `editCaseId`, hydrate the form from the
  // local DB row (or fall back to Supabase if not cached). The submit path
  // then performs an UPDATE rather than an INSERT.
  useEffect(() => {
    if (!editCaseId) return;
    (async () => {
      const { data } = await supabase
        .from('case_entries')
        .select('id,template_id,status,is_deidentified,patient_age_years,case_date,field_values')
        .eq('id', editCaseId)
        .is('deleted_at', null)
        .single();
      if (data) {
        setEditCaseStatus((data as { status?: string | null }).status ?? null);
        const { data: phi } = await supabase.rpc('reveal_case_phi', { p_case_id: editCaseId });
        const identifiers = phi as { patient_mrn?: string | null; patient_dob?: string | null } | null;
        setIsDeidentified(Boolean(data.is_deidentified));
        setPatientMrn(identifiers?.patient_mrn ?? '');
        setPatientDob(identifiers?.patient_dob ?? '');
        setPatientAge(data.patient_age_years != null ? String(data.patient_age_years) : '');
        setCaseDate(data.case_date ?? '');
        setSelectedTemplateId(String(data.template_id ?? ''));
        const fv = typeof data.field_values === 'string'
          ? (() => { try { return JSON.parse(data.field_values) as Record<string, string>; } catch { return {}; } })()
          : ((data.field_values as Record<string, string>) ?? {});
        setFieldValues(fv);
      } else {
        Alert.alert('Case not found', 'The case you tried to edit is no longer available.');
      }
    })();
  }, [editCaseId]);

  // When the route is opened with `duplicateCaseId`, fetch the source case
  // and hydrate the form — PHI fields are always cleared, case_date is set to
  // today, and the submit path uses INSERT (default) rather than UPDATE.
  useEffect(() => {
    if (!duplicateCaseId) return;
    (async () => {
      const { data, error } = await supabase
        .from('case_entries')
        .select('template_id, is_deidentified, patient_age_years, case_date, field_values')
        .eq('id', duplicateCaseId)
        .is('deleted_at', null)
        .single();
      if (error || !data) {
        Alert.alert('Source case not found', 'Could not load the case you want to duplicate.');
        return;
      }
      setIsDeidentified(Boolean(data.is_deidentified));
      setPatientMrn('');
      setPatientDob('');
      setPatientAge(data.patient_age_years != null ? String(data.patient_age_years) : '');
      setCaseDate(toLocalDateISO());
      const tmplId = String(data.template_id ?? '');
      setSelectedTemplateId(tmplId);
      const fv = typeof data.field_values === 'string'
        ? (() => { try { return JSON.parse(data.field_values) as Record<string, string>; } catch { return {}; } })()
        : ((data.field_values as Record<string, string>) ?? {});
      setFieldValues(fv);
      // If templates are already loaded, auto-select the matching template
      const t = templatesRef.current.find((x) => x.id === tmplId);
      if (t) {
        setSelectedTemplate(t);
      }
    })();
  }, [duplicateCaseId]);

  // When the route is opened with `repeatLastEntry=true`, find the resident's
  // most recent case and hydrate as a duplicate.
  useEffect(() => {
    if (String(repeatLastEntry) !== 'true') return;
    (async () => {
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
        .select('id, template_id, is_deidentified, patient_age_years, field_values')
        .eq('resident_id', profile.id)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      if (error || !data) {
        Alert.alert('No previous entry', 'You have no previous case entries to repeat from.');
        return;
      }
      // Reuse the duplicate hydration for the most recent case
      setIsDeidentified(Boolean(data.is_deidentified));
      setPatientMrn('');
      setPatientDob('');
      setPatientAge(data.patient_age_years != null ? String(data.patient_age_years) : '');
      setCaseDate(toLocalDateISO());
      const tmplId = String(data.template_id ?? '');
      setSelectedTemplateId(tmplId);
      const fv = typeof data.field_values === 'string'
        ? (() => { try { return JSON.parse(data.field_values) as Record<string, string>; } catch { return {}; } })()
        : ((data.field_values as Record<string, string>) ?? {});
      setFieldValues(fv);
      const t = templatesRef.current.find((x) => x.id === tmplId);
      if (t) {
        setSelectedTemplate(t);
      }
    })();
  }, [repeatLastEntry]);

  useEffect(() => {
    (async () => {
      try {
        await clearLegacyPlaintextDraft();
        const data = await loadDraft();
        if (data) {
          const hasData = data.selectedTemplateId || data.patientMrn;
          if (hasData) {
            Alert.alert('Unsaved Draft', 'You have an unsaved case draft. Recover it?', [
              { text: 'Discard', style: 'destructive', onPress: () => clearDraft() },
              { text: 'Recover', onPress: () => {
                if (data.selectedTemplateId) setSelectedTemplateId(data.selectedTemplateId);
                if (data.patientMrn !== undefined) setPatientMrn(data.patientMrn);
                if (data.patientDob !== undefined) setPatientDob(data.patientDob);
                if (data.fieldValues !== undefined) setFieldValues(data.fieldValues);
                if (data.isDeidentified !== undefined) setIsDeidentified(data.isDeidentified);
                if (data.step !== undefined) setStep(data.step);
              }},
            ]);
          } else {
            await clearDraft();
          }
        }
      } catch { /* ignore parse errors */ }
    })();
  }, []);

  useEffect(() => {
    return syncService.onStatusChange(setSyncStatus);
  }, []);

  const toggleFavorite = useCallback(async (templateId: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    if (favoriteIds.has(templateId)) {
      const { error } = await supabase
        .from('template_favorites')
        .delete()
        .eq('user_id', user.id)
        .eq('template_id', templateId);
      if (error) { Alert.alert('Error', 'Failed to remove favorite.'); return; }
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        next.delete(templateId);
        return next;
      });
      setTemplates((prev) =>
        prev.map((t) =>
          t.id === templateId ? { ...t, is_favorite: false } as unknown as CaseTemplate : t
        )
      );
    } else {
      const { error } = await supabase
        .from('template_favorites')
        .insert({ user_id: user.id, template_id: templateId });
      if (error) { Alert.alert('Error', 'Failed to add favorite.'); return; }
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        next.add(templateId);
        return next;
      });
      setTemplates((prev) =>
        prev.map((t) =>
          t.id === templateId ? { ...t, is_favorite: true } as unknown as CaseTemplate : t
        )
      );
    }
  }, [favoriteIds]);

  const selectTemplate = useCallback((t: CaseTemplate) => {
    setSelectedTemplate(t);
    const defaults: Record<string, string> = {};
    for (const field of t.fields) {
      defaults[field.key] = '';
    }
    setFieldValues(defaults);
  }, []);

  const setFieldValue = (key: string, value: string) => {
    setFieldValues((prev) => ({ ...prev, [key]: value }));
    if (validationError) setValidationError(null);
  };

  const handleSubmit = async () => {
    if (!selectedTemplate || isSubmitting.current) return;

    const entryData = isDeidentified
      ? {
          template_id: selectedTemplate.id,
          patient_age_years: Number(patientAge) || 0,
          patient_hash: null as string | null,
          case_date: caseDate,
          field_values: fieldValues,
          is_deidentified: true as const,
        }
      : {
          template_id: selectedTemplate.id,
          patient_mrn: patientMrn,
          patient_dob: patientDob,
          case_date: caseDate,
          field_values: fieldValues,
          is_deidentified: false as const,
        };

    setValidationError(null);
    const validation = caseEntrySchema.safeParse(entryData);
    if (!validation.success) {
      const firstError = validation.error.issues[0];
      setValidationError(firstError?.message ?? 'Invalid case data');
      return;
    }

    isSubmitting.current = true;
    setSubmitting(true);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSubmitting(false); isSubmitting.current = false; return; }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, tenant_id')
      .eq('user_id', user.id)
      .single();

    if (!profile) { setSubmitting(false); isSubmitting.current = false; return; }

    const { data: tenant } = await supabase
      .from('tenants')
      .select('tenant_type')
      .eq('id', profile.tenant_id)
      .single();

    // Edits always re-submit for approval (status='pending' if individual, else
    // 'draft' for the supervisor queue). New cases follow the same rule.
    const status = tenant?.tenant_type === 'individual' ? 'pending' : 'draft';

    let patientHash: string | null = null;
    if (!isDeidentified && patientMrn) {
      const { data: hashData, error: hashError } = await supabase.rpc('hash_patient_mrn', {
        p_mrn: patientMrn,
        p_tenant_id: profile.tenant_id,
      });
      if (hashError || !hashData) {
        setSubmitting(false);
        isSubmitting.current = false;
        setValidationError('Could not compute patient hash. Please try again.');
        return;
      }
      patientHash = hashData as string;
    }

    const caseData = buildCasePayload({
      tenantId: profile.tenant_id,
      residentId: profile.id,
      templateId: selectedTemplate.id,
      patientMrn,
      patientDob,
      patientAge,
      caseDate,
      fieldValues,
      isDeidentified,
      status,
      patientHash,
    });

    if (editCaseId) {
      // M3: edits go through the same durable submit path (never silently online-only).
      const capability =
        await bestKnownCapability(supabase as never);
      // H6: never send status on a draft edit. For a rejected row the
      // correction path saves it back to draft (write-once only admits
      // rejected -> draft); submit then owns draft -> pending.
      const editPayload: Record<string, unknown> = { ...caseData };
      delete editPayload.status;
      const correctionStatus = correctionStatusForEdit(editCaseStatus);
      if (correctionStatus) editPayload.status = correctionStatus;
      const outcome = await submitCase(
        {
          capability,
          insertRow: async () => ({ serverId: null }),
          updateRow: async (targetId, payload) => {
            const { error } = await supabase.from('case_entries').update(payload).eq('id', targetId);
            if (error) throw new Error(error.message);
          },
        },
        { action: 'update', targetId: editCaseId, payload: editPayload },
      );
      if (outcome.kind === 'submitted') {
        // Submit/reopen through the web API so supervisor approvals, the
        // webhook and the push all fire (individual tenants auto-approve).
        const submitted = await submitSavedCase(editCaseId);
        if (!submitted.ok) {
          setSubmitting(false);
          isSubmitting.current = false;
          setValidationError(
            `Case saved as a draft, but submission failed (${submitted.error}). Open My Cases to submit it.`,
          );
          return;
        }
        haptics.submitSuccess();
        setConfirmationSuccess(true);
        confirmationTypeRef.current = 'submitted';
        setShowConfirmation(true);
      } else if (outcome.kind === 'queued-locally') {
        haptics.offlineSave();
        setConfirmationSuccess(false);
        confirmationTypeRef.current = 'offline';
        setShowConfirmation(true);
      } else {
        setSubmitting(false);
        isSubmitting.current = false;
        setValidationError(`Could not save this case (${outcome.reason}). Check your connection and try again.`);
      }
      setTimeout(() => {
        setShowConfirmation(false);
        setSubmitting(false);
        isSubmitting.current = false;
        confirmationTypeRef.current = null;
      }, 2000);
      return;
    }

    // M3: single durable submit path — submitted vs saved-on-device vs rejected.
    const capability =
      await bestKnownCapability(supabase as never);
    const outcome = await submitCase(
      {
        capability,
        insertRow: async (payload) => {
          const { data, error } = await supabase.from('case_entries').insert(payload).select('id').single();
          if (error) throw new Error(error.message);
          return { serverId: (data as { id?: string } | null)?.id ?? null };
        },
        updateRow: async () => ({}),
      },
      { action: 'insert', payload: caseData },
    );
    if (outcome.kind === 'submitted') {
      // The row was inserted as a draft for institution tenants. Submit it
      // through the web path so it reaches the supervisor queue, webhook and
      // push — previously the app inserted status='pending' and skipped all.
      if (tenant?.tenant_type !== 'individual') {
        if (!outcome.serverId) {
          setSubmitting(false);
          isSubmitting.current = false;
          setValidationError('Case saved as a draft, but its id was not returned. Open My Cases to submit it.');
          return;
        }
        const submitted = await submitSavedCase(outcome.serverId);
        if (!submitted.ok) {
          await clearDraft();
          setSubmitting(false);
          isSubmitting.current = false;
          setValidationError(
            `Case saved as a draft, but submission failed (${submitted.error}). Open My Cases to submit it.`,
          );
          return;
        }
      }
      await clearDraft();
      haptics.submitSuccess();
      setConfirmationSuccess(true);
      confirmationTypeRef.current = 'submitted';
      setShowConfirmation(true);
    } else if (outcome.kind === 'queued-locally') {
      haptics.offlineSave();
      // Queued means saved on this device, not submitted — say exactly that.
      setConfirmationSuccess(false);
      confirmationTypeRef.current = 'offline';
      setShowConfirmation(true);
    } else {
      setValidationError(`Could not save this case (${outcome.reason}). Please try again.`);
    }

    setTimeout(() => {
      setShowConfirmation(false);
      setSubmitting(false);
      isSubmitting.current = false;
      if (confirmationTypeRef.current === 'submitted') {
        setPatientMrn('');
        setPatientDob('');
        setPatientAge('');
        setCaseDate('');
        setFieldValues({});
        setConfirmationSuccess(false);
      } else if (confirmationTypeRef.current === 'offline') {
        setConfirmationSuccess(false);
      }
      confirmationTypeRef.current = null;
    }, 2000);
  };

  const p = paletteFor(useTheme().mode);
  const fieldStyle = {
    backgroundColor: p.input,
    borderColor: p.ruleStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontFamily: clinicalTokens.fonts.body,
    color: p.ink,
  };
  const labelStyle = {
    fontFamily: clinicalTokens.fonts.body,
    fontSize: 12,
    fontWeight: '500' as const,
    color: p.quiet,
    marginBottom: 6,
  };
  const sheetStyle = {
    backgroundColor: p.sheet,
    borderColor: p.rule,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
  };

  const renderField = (field: TemplateField) => {
    const value = fieldValues[field.key] ?? '';

    if (field.type === 'select' && field.options) {
      return (
        <View key={field.key} style={{ marginBottom: 16 }}>
          <Text style={labelStyle}>{field.label}</Text>
          {!value ? (
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: p.quiet, marginBottom: 6 }}>
              Select one
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {field.options.map((opt) => {
              const selected = value === opt;
              return (
                <TouchableOpacity
                  key={opt}
                  onPress={() => { setFieldValue(field.key, opt); haptics.selection(); }}
                  accessibilityLabel={opt}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={{
                    minHeight: 40,
                    justifyContent: 'center',
                    paddingHorizontal: 12,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: selected ? p.accent : p.ruleStrong,
                    backgroundColor: selected ? p.accentSoft : 'transparent',
                  }}
                >
                  <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, color: selected ? p.accentText : p.ink }}>
                    {opt}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      );
    }

    if (field.type === 'textarea') {
      return (
        <View key={field.key} style={{ marginBottom: 16 }}>
          <Text style={labelStyle}>{field.label}</Text>
          <TextInput
            style={{ ...fieldStyle, minHeight: 104, textAlignVertical: 'top' }}
            multiline
            returnKeyType="next"
            placeholderTextColor={p.quiet}
            value={value}
            onChangeText={(t) => setFieldValue(field.key, t)}
            accessibilityLabel={field.label}
          />
        </View>
      );
    }

    return (
      <View key={field.key} style={{ marginBottom: 16 }}>
        <Text style={labelStyle}>{field.label}</Text>
        <TextInput
          style={fieldStyle}
          placeholderTextColor={p.quiet}
          returnKeyType="next"
          blurOnSubmit={false}
          keyboardType={field.type === 'number' ? 'numeric' : 'default'}
          value={value}
          onChangeText={(t) => setFieldValue(field.key, t)}
          accessibilityLabel={field.label}
        />
      </View>
    );
  };

  const renderSyncBanner = () => {
    if (syncStatus === 'idle') return null;
    const config = {
      syncing: { text: 'Syncing changes…', icon: 'cloud-upload-outline' as const, tone: p.accentText, bg: p.accentSoft },
      error: { text: 'Sync failed. It will retry.', icon: 'alert-circle-outline' as const, tone: p.danger, bg: p.dangerSoft },
      offline: { text: 'Offline. The case is saved on this device.', icon: 'cloud-offline-outline' as const, tone: p.warning, bg: p.warningSoft },
      synced: { text: 'Synced', icon: 'checkmark-circle-outline' as const, tone: p.success, bg: p.successSoft },
    };
    const c = config[syncStatus as keyof typeof config] ?? config.syncing;
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: p.rule,
          backgroundColor: c.bg,
          paddingHorizontal: 12,
          paddingVertical: 8,
          marginBottom: 12,
        }}
      >
        <Ionicons name={c.icon} size={16} color={c.tone} />
        <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: c.tone }}>{c.text}</Text>
      </View>
    );
  };

  const renderConfirmation = () => (
    <Modal transparent animationType="fade" visible={showConfirmation}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.scrim, paddingHorizontal: 32 }}>
        <View style={{ backgroundColor: p.sheet, borderColor: p.rule, borderWidth: 1, borderRadius: 18, padding: 28, alignItems: 'center', width: '100%', maxWidth: 320 }}>
          <Ionicons
            name={confirmationSuccess ? 'checkmark-circle' : 'cloud-done-outline'}
            size={52}
            color={confirmationSuccess ? p.success : p.warning}
          />
          <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 18, fontWeight: '600', color: p.ink, marginTop: 12, textAlign: 'center' }}>
            {confirmationSuccess ? 'Case logged' : 'Saved offline'}
          </Text>
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.muted, marginTop: 4, textAlign: 'center' }}>
            {confirmationSuccess ? 'Pending verification' : 'It will sync when the phone is online.'}
          </Text>
        </View>
      </View>
    </Modal>
  );

  const renderTemplateCard = useCallback(({ item: t }: { item: CaseTemplate }) => {
    const tmpl = t as unknown as TemplateWithMeta;
    return (
      <View
        style={{
          minHeight: 76,
          borderBottomWidth: 1,
          borderColor: p.rule,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <TouchableOpacity
          onPress={() => selectTemplate(t)}
          accessibilityLabel={`${t.specialty} - ${t.name} template`}
          accessibilityRole="button"
          style={{ flex: 1, minHeight: 76, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: p.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={getSpecialtyIcon(t.specialty)} size={18} color={p.accentText} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 16, fontWeight: '600', color: p.ink }}>
              {t.name}
            </Text>
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: p.muted, marginTop: 2 }}>
              {t.specialty}
              {'  '}
              {t.fields.length} field{t.fields.length !== 1 ? 's' : ''}
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => toggleFavorite(t.id)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityLabel={tmpl.is_favorite ? 'Remove from favorites' : 'Add to favorites'}
          accessibilityRole="button"
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ fontSize: 18, color: tmpl.is_favorite ? p.warning : p.quiet }}>
            {tmpl.is_favorite ? '★' : '☆'}
          </Text>
        </TouchableOpacity>
      </View>
    );
  }, [selectTemplate, toggleFavorite, p]);

  if (loading) {
    return (
      <ScreenWrapper title="Log Case" featureKey="log_case" scroll={false}>
        <View style={{ marginBottom: 12 }}>
          <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 20, fontWeight: '600', color: p.ink }}>
            Choose a template
          </Text>
        </View>
        <View>
          {[1, 2, 3].map((i) => (
            <View
              key={i}
              style={{ height: 76, borderBottomWidth: 1, borderColor: p.rule, justifyContent: 'center', gap: 6 }}
            >
              <View style={{ height: 14, width: '55%', borderRadius: 4, backgroundColor: p.sheetAlt }} />
              <View style={{ height: 10, width: '35%', borderRadius: 4, backgroundColor: p.sheetAlt }} />
            </View>
          ))}
        </View>
      </ScreenWrapper>
    );
  }

  if (!selectedTemplate) {
    return (
      <ScreenWrapper title="Log Case" featureKey="log_case" scroll={false}>
        {renderSyncBanner()}
        <FlatList
          data={templates}
          keyExtractor={(t) => t.id}
          renderItem={renderTemplateCard}
          contentContainerStyle={{ paddingBottom: 24 }}
          ListHeaderComponent={
            <View style={{ marginBottom: 12 }}>
              <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 20, fontWeight: '600', color: p.ink }}>
                Choose a template
              </Text>
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.muted, marginTop: 2 }}>
                The fields come from your institution’s case templates.
              </Text>
            </View>
          }
          ListEmptyComponent={
            <View style={{ alignItems: 'center', paddingVertical: 48 }}>
              <Ionicons name="clipboard-outline" size={40} color={p.quiet} />
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, lineHeight: 20, color: p.muted, textAlign: 'center', marginTop: 12, maxWidth: 260 }}>
                {fetchError ? 'The templates could not be loaded.' : 'No templates are available yet. Your programme director sets them.'}
              </Text>
              {fetchError && (
                <TouchableOpacity
                  onPress={loadTemplates}
                  accessibilityLabel="Retry loading templates"
                  accessibilityRole="button"
                  style={{ marginTop: 16, minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, borderRadius: 10, borderWidth: 1, borderColor: p.ruleStrong }}
                >
                  <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, color: p.ink }}>Try again</Text>
                </TouchableOpacity>
              )}
            </View>
          }
        />
      </ScreenWrapper>
    );
  }

  return (
    <ScreenWrapper title="Log Case" featureKey="log_case" scroll={false}>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
          {renderSyncBanner()}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <TouchableOpacity
              onPress={() => setSelectedTemplate(null)}
              accessibilityLabel="Back to template selection"
              accessibilityRole="button"
              style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name="arrow-back" size={22} color={p.ink} />
            </TouchableOpacity>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 18, fontWeight: '600', color: p.ink }} numberOfLines={2}>
                {selectedTemplate.name}
              </Text>
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: p.muted, marginTop: 2 }}>
                {selectedTemplate.specialty}
              </Text>
            </View>
          </View>

          <View style={sheetStyle}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 15, color: p.ink }}>De-identified entry</Text>
                <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: p.muted, marginTop: 2 }}>
                  {isDeidentified ? 'No patient identifiers are stored.' : 'Patient identifiers are required.'}
                </Text>
              </View>
              <Switch
                value={isDeidentified}
                onValueChange={setIsDeidentified}
                trackColor={{ false: p.ruleStrong, true: p.accent }}
                thumbColor={p.onAccent}
                accessibilityLabel="Toggle de-identification"
              />
            </View>

            <View style={{ marginTop: 16 }}>
              {isDeidentified ? (
                <>
                  <Text style={labelStyle}>Patient age (years)</Text>
                  <TextInput
                    style={fieldStyle}
                    placeholderTextColor={p.quiet}
                    keyboardType="numeric"
                    returnKeyType="next"
                    blurOnSubmit={false}
                    value={patientAge}
                    onChangeText={setPatientAge}
                    accessibilityLabel="Patient age in years"
                  />
                </>
              ) : (
                <>
                  <Text style={labelStyle}>Medical record number</Text>
                  <TextInput
                    style={fieldStyle}
                    placeholderTextColor={p.quiet}
                    returnKeyType="next"
                    blurOnSubmit={false}
                    value={patientMrn}
                    onChangeText={setPatientMrn}
                    accessibilityLabel="Patient MRN"
                  />
                  <View style={{ height: 14 }} />
                  <DateField
                    label="Date of birth"
                    accessibilityLabel="Patient date of birth"
                    value={patientDob}
                    onChange={setPatientDob}
                    maximumDate={new Date()}
                  />
                </>
              )}

              <View style={{ height: 14 }} />
              <DateField
                label="Case date"
                accessibilityLabel="Case date"
                value={caseDate}
                onChange={setCaseDate}
                maximumDate={new Date()}
              />
            </View>
          </View>

          <View style={sheetStyle}>
            <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 16, fontWeight: '600', color: p.ink, marginBottom: 12 }}>
              Procedure
            </Text>
            {selectedTemplate.fields.map(renderField)}
          </View>
        </ScrollView>

        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 16,
            paddingTop: 12,
            paddingBottom: Math.max(16, Platform.OS === 'ios' ? 34 : 16),
            borderTopWidth: 1,
            borderColor: p.rule,
            backgroundColor: p.bg,
          }}
        >
          {validationError ? (
            <View style={{ backgroundColor: p.dangerSoft, borderColor: p.danger, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 10 }}>
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, lineHeight: 19, color: p.danger }}>
                {validationError}
              </Text>
            </View>
          ) : null}
          <TouchableOpacity
            onPress={handleSubmit}
            disabled={submitting}
            accessibilityLabel="Submit case for verification"
            accessibilityRole="button"
            style={{
              backgroundColor: p.accent,
              borderRadius: 12,
              minHeight: 50,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: submitting ? 0.6 : 1,
            }}
          >
            {submitting ? (
              <ActivityIndicator color={p.onAccent} />
            ) : (
              <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 16, fontWeight: '600', color: p.onAccent }}>
                {editCaseId ? 'Resubmit for verification' : 'Submit for verification'}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        {renderConfirmation()}
      </KeyboardAvoidingView>
    </ScreenWrapper>
  );
}
