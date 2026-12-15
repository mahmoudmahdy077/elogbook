import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, ScrollView, ActivityIndicator, TouchableOpacity, FlatList, RefreshControl, TextInput } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { router, useFocusEffect } from 'expo-router';
import NetInfo from '@react-native-community/netinfo';

import { syncService } from '../../lib/sync';
import { supabase } from '../../lib/supabase';
import { NativeStatusBadge as StatusBadge } from '@elogbook/shared/components/native';
import { clinicalTokens } from '@elogbook/shared';
import ScreenWrapper from '../../components/ScreenWrapper';
import type { CaseStatus } from '@elogbook/shared';

interface CaseData {
  id: string;
  patient_mrn: string | null;
  patient_hash: string | null;
  patient_dob: string | null;
  case_date: string;
  status: CaseStatus;
  template_name: string;
  template_specialty: string;
  is_deidentified: boolean;
  local_sync_status: string;
}

type FilterType = 'all' | 'draft' | 'pending' | 'approved' | 'rejected' | 'conflict';

const FILTER_CHIPS: { key: FilterType; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Drafts' },
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'conflict', label: 'Conflicts' },
];

const SYNC_STATUS_LABELS: Record<string, string> = {
  draft: 'Offline',
  modified: 'Modified',
  conflict: 'Conflict',
  synced: '',
};

const CaseCard = React.memo(function CaseCard({
  item,
  onPress,
}: {
  item: CaseData;
  onPress: (c: CaseData) => void;
}) {
  return (
    <TouchableOpacity
      className="bg-white rounded-xl p-4 border border-[#007AFF]/15 mb-3"
      onPress={() => onPress(item)}
      accessibilityLabel={`${item.template_specialty} - ${item.template_name}`}
      accessibilityRole="button"
    >
      <View className="flex-row justify-between items-start">
        <View className="flex-1 mr-3">
          <Text className="text-[#000000]" style={{ fontFamily: clinicalTokens.fonts.heading }}>
            {item.template_specialty} - {item.template_name}
          </Text>
          <Text className="text-text-muted text-xs mt-1" style={{ fontFamily: clinicalTokens.fonts.mono }}>
            {item.is_deidentified ? `Hash: ${item.patient_hash?.slice(0, 12) ?? '—'}` : `MRN: ${item.patient_mrn ?? '—'}`}
          </Text>
          <Text className="text-text-muted text-xs mt-1" style={{ fontFamily: clinicalTokens.fonts.mono }}>
            {item.case_date}
          </Text>
        </View>
        <View className="flex-col items-end gap-1">
          <StatusBadge status={item.status} />
          {SYNC_STATUS_LABELS[item.local_sync_status] ? (
            <Text className="text-xs text-text-muted" style={{ fontFamily: clinicalTokens.fonts.body }}>{SYNC_STATUS_LABELS[item.local_sync_status]}</Text>
          ) : null}
          <TouchableOpacity
            onPress={() => router.push({ pathname: '/log-case', params: { duplicateCaseId: item.id } })}
            className="mt-1"
            accessibilityLabel="Duplicate this case"
            accessibilityRole="button"
          >
            <Text className="text-primary text-xs" style={{ fontFamily: clinicalTokens.fonts.heading }}>Duplicate</Text>
          </TouchableOpacity>
        </View>
      </View>
    </TouchableOpacity>
  );
});

export default function MyCasesScreen() {
  const [cases, setCases] = useState<CaseData[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterType>('all');
  const [query, setQuery] = useState('');
  const [conflictDrafts, setConflictDrafts] = useState<{ entryId: string; residentId: string }[]>([]);
  const [isOffline, setIsOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [limit, setLimit] = useState(100);

  const loadCases = useCallback(async () => {
    setLoading(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setLoading(false); return; }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id')
      .eq('user_id', user.id)
      .single();

    if (!profile) { setLoading(false); return; }

    const { data: entries } = await supabase
      .from('case_entries')
      .select('id, patient_hash, case_date, status, is_deidentified, template_id, case_templates(name, specialty)')
      .eq('resident_id', profile.id)
      .is('deleted_at', null)
      .order('case_date', { ascending: false })
      .range(0, limit - 1);

    const phiById = new Map<string, { mrn_masked: string | null; dob_masked: string | null; has_phi: boolean }>();
    if ((entries ?? []).length > 0) {
      const { data: phiRows } = await supabase.rpc('get_case_phi_display', {
        p_case_ids: (entries ?? []).map((e: { id: string }) => e.id),
      });
      for (const row of (phiRows ?? []) as Array<{ entry_id: string; mrn_masked: string | null; dob_masked: string | null; has_phi: boolean }>) {
        phiById.set(row.entry_id, row);
      }
    }

    const mapped: CaseData[] = (entries ?? []).map((entry) => {
      const phi = phiById.get(entry.id);
      return {
        id: entry.id,
        patient_mrn: phi?.has_phi ? phi.mrn_masked : null,
        patient_hash: entry.patient_hash,
        patient_dob: phi?.has_phi ? phi.dob_masked : null,
        case_date: entry.case_date,
        status: entry.status ?? ('draft' as CaseStatus),
        // PostgREST returns to-one joins as arrays; index before reading
        template_name: (entry.case_templates as { name: string }[] | null)?.[0]?.name ?? '',
        template_specialty: (entry.case_templates as { specialty: string | null }[] | null)?.[0]?.specialty ?? '',
        is_deidentified: entry.is_deidentified ?? true,
        // Server rows are by definition synced; local-only pending rows live in WatermelonDB.
        local_sync_status: 'synced',
      };
    });

    setCases(mapped);
    setConflictDrafts([]);

    setLoading(false);
  }, [limit]);

  useFocusEffect(
    useCallback(() => {
      loadCases();
    }, [loadCases]),
  );

  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      setIsOffline(state.isConnected !== true);
    });
    const unsubConflict = syncService.setConflictCallback((_residentId, entryId) => {
      setConflictDrafts((prev) =>
        prev.some((c) => c.entryId === entryId) ? prev : [...prev, { entryId, residentId: '' }],
      );
      loadCases();
    });
    return () => {
      unsub();
      unsubConflict();
    };
  }, [loadCases]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await syncService.initSync();
    await loadCases();
    setRefreshing(false);
  }, [loadCases]);

  const filteredCases = useMemo(() => {
    const base =
      filter === 'all'
        ? cases
        : filter === 'conflict'
          ? cases.filter(c => conflictDrafts.some(d => d.entryId === c.id))
          : cases.filter(c => c.status === filter);
    const needle = query.trim().toLowerCase();
    if (!needle) return base;
    return base.filter((c) =>
      [c.template_name, c.template_specialty, c.case_date, c.patient_hash, c.patient_mrn, c.status]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [filter, cases, conflictDrafts, query]);

  const handleCaseTap = useCallback((c: CaseData) => {
    if (c.status === 'rejected') {
      // Rejected cases go straight back into the edit flow
      router.push({ pathname: '/log-case', params: { editCaseId: c.id } });
      return;
    }
    // All other statuses open the shared detail screen (was previously a
    // dead tap for draft/pending/approved/conflict)
    router.push({ pathname: '/(tabs)/case-detail', params: { caseId: c.id } });
  }, []);

  const renderItem = useCallback(
    ({ item, index }: { item: CaseData; index: number }) => (
      <Animated.View entering={FadeInDown.delay(index * 80).springify()}>
        <CaseCard item={item} onPress={handleCaseTap} />
      </Animated.View>
    ),
    [handleCaseTap],
  );

  if (loading) {
    return (
      <View className="flex-1 bg-backdrop items-center justify-center">
        <ActivityIndicator color={clinicalTokens.colors.primary.DEFAULT} size="large" />
      </View>
    );
  }

  return (
    <ScreenWrapper title="My Cases" featureKey="my_cases" scroll={false}>
      {isOffline && (
        <View className="bg-red-500/10 border-b border-red-500/30 px-4 py-2">
          <Text className="text-red-400 text-sm text-center" style={{ fontFamily: clinicalTokens.fonts.body }}>Offline — showing cached data</Text>
        </View>
      )}

      {conflictDrafts.length > 0 && (
        <View className="bg-amber-500/10 border-b border-amber-500/30 px-4 py-3 flex-row items-center gap-2">
          <Text className="text-amber-400 text-sm flex-1" style={{ fontFamily: clinicalTokens.fonts.body }}>
            Case updated by supervisor — offline edits saved as new draft
          </Text>
          <TouchableOpacity onPress={() => setFilter('conflict')}>
            <Text className="text-amber-400 text-sm" style={{ fontFamily: clinicalTokens.fonts.heading }}>View</Text>
          </TouchableOpacity>
        </View>
      )}

      <TextInput
        value={query}
        onChangeText={(v) => setQuery(v.slice(0, 80))}
        placeholder="Search by date, template or patient hash"
        placeholderTextColor={clinicalTokens.colors.text.muted}
        accessibilityLabel="Search cases"
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: 12,
          borderWidth: 1,
          borderColor: 'rgba(0,122,255,0.15)',
          paddingHorizontal: 14,
          paddingVertical: 10,
          marginBottom: 10,
          fontFamily: clinicalTokens.fonts.body,
          fontSize: 14,
          color: clinicalTokens.colors.text.primary,
        }}
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} className="gap-2 mb-3">
        {FILTER_CHIPS.map((chip) => (
          <TouchableOpacity
            key={chip.key}
            className={`rounded-full px-4 py-1.5 mr-2 border ${
              filter === chip.key
                ? 'bg-primary border-teal-500'
                : 'bg-white border-[#007AFF]/15'
            }`}
            onPress={() => setFilter(chip.key)}
          >
            <Text className={`text-xs ${filter === chip.key ? 'text-white' : 'text-[#3C3C43]'}`} style={{ fontFamily: clinicalTokens.fonts.heading }}>
              {chip.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <FlatList
        data={filteredCases}
        keyExtractor={(c) => c.id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={clinicalTokens.colors.primary.DEFAULT} />
        }
        contentContainerStyle={{ paddingBottom: 20 }}
        ListEmptyComponent={
          <View className="bg-white rounded-xl p-6 border border-[#007AFF]/15 items-center">
            <Text className="text-gray-500" style={{ fontFamily: clinicalTokens.fonts.body }}>No cases found.</Text>
          </View>
        }
        ListFooterComponent={
          cases.length >= limit ? (
            <TouchableOpacity
              onPress={() => setLimit((current) => current + 100)}
              accessibilityRole="button"
              accessibilityLabel="Load more cases"
              style={{ alignItems: 'center', paddingVertical: 14 }}
            >
              <Text style={{ fontFamily: clinicalTokens.fonts.heading, color: clinicalTokens.colors.primary.DEFAULT }}>
                Load more
              </Text>
            </TouchableOpacity>
          ) : null
        }
        renderItem={renderItem}
      />
    </ScreenWrapper>
  );
}