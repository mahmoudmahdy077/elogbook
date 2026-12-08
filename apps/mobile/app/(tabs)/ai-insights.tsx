import { useState, useEffect, useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from '../../lib/supabase';
import { aiQuerySchema } from '@elogbook/shared';
import { clinicalTokens, toLocalDateISO } from '@elogbook/shared';
import ScreenWrapper from '../../components/ScreenWrapper';
import type { UserRole } from '@elogbook/shared';
import { NativeGlassPanel as GlassPanel } from '@elogbook/shared/components/native';

export default function AIInsightsScreen() {
  const [query, setQuery] = useState('');
  const [response, setResponse] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);
  const [quotaUsed, setQuotaUsed] = useState(0);
  const [quotaLimit, setQuotaLimit] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setLoading(false);
      return;
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, role, tenant_id')
      .eq('user_id', user.id)
      .single();

    if (!profile) {
      setLoading(false);
      return;
    }

    setRole(profile.role as UserRole);

    if (profile.role === 'resident' || profile.role === 'director' || profile.role === 'admin') {
      const today = toLocalDateISO();
      const { count } = await supabase
        .from('ai_query_logs')
        .select('*', { count: 'exact', head: true })
        .eq('resident_id', profile.id)
        .gte('created_at', today);

      setQuotaUsed(count ?? 0);

      // Real per-resident limit lives in resident_ai_toggle (default 50,
      // admin/payment adjustable via grant_ai_quota). Null limit => hide
      // the quota line instead of showing a fabricated number.
      const { data: toggle } = await supabase
        .from('resident_ai_toggle')
        .select('quota_limit, enabled')
        .eq('resident_id', profile.id)
        .maybeSingle();
      setQuotaLimit(toggle?.enabled && typeof toggle.quota_limit === 'number' ? toggle.quota_limit : null);
    }

    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile]),
  );

  useEffect(() => {
    const netUnsub = NetInfo.addEventListener((state) => {
      setIsOffline(state.isConnected !== true);
    });

    return () => {
      netUnsub();
    };
  }, []);

  const canAccess = role === 'director' || role === 'resident' || role === 'admin';
  const quotaRemaining = quotaLimit === null ? null : quotaLimit - quotaUsed;

  const handleSubmit = useCallback(async () => {
    if (!query.trim() || !canAccess) return;

    setError(null);
    setSubmitting(true);
    setResponse('');

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;

      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, tenant_id')
        .eq('user_id', user.id)
        .single();

      if (profileError || !profile) {
        setError('Unable to verify your identity. Please try logging in again.');
        return;
      }

      const validation = aiQuerySchema.safeParse({
        query: query.trim(),
        resident_id: profile.id,
        tenant_id: profile.tenant_id,
      });

      if (!validation.success) {
        setError('Please enter a valid clinical question or reflection.');
        return;
      }

      const { data, error: rpcError } = await supabase.functions.invoke('ai-insights', {
        body: validation.data,
      });

      if (rpcError) throw rpcError;

      setResponse(data?.response ?? data?.text ?? JSON.stringify(data));
      setQuotaUsed((prev) => prev + 1);
    } catch (err: unknown) {
      setError((err as Error)?.message ?? 'Failed to get AI insights. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }, [query, canAccess]);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center" style={{ backgroundColor: clinicalTokens.colors.backdrop.dark }}>
        <ActivityIndicator color={clinicalTokens.colors.primary.DEFAULT} size="large" />
      </View>
    );
  }

  if (!canAccess) {
    return (
      <View className="flex-1 items-center justify-center px-4" style={{ backgroundColor: clinicalTokens.colors.backdrop.dark }}>
        <Text className="text-gray-500 text-center">
          AI Insights is available for residents and directors only.
        </Text>
      </View>
    );
  }

  return (
    <ScreenWrapper title="AI Insights" featureKey="ai_insights" scroll={false}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <Animated.View entering={FadeIn.delay(100).springify()}>
            <Text className="text-[#000000] text-2xl mb-1" style={{ fontFamily: clinicalTokens.fonts.heading }}>AI Insights</Text>
            <Text className="text-text-muted text-xs mb-4" style={{ fontFamily: clinicalTokens.fonts.mono }}>
            {quotaLimit === null
              ? `${quotaUsed} queries used today`
              : `${quotaUsed} of ${quotaLimit} queries used today`}
          </Text>
          </Animated.View>

        {isOffline && (
          <Animated.View entering={FadeIn.delay(150).springify()}>
            <View className="bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2 mb-4">
              <Text className="text-red-400 text-sm text-center" style={{ fontFamily: clinicalTokens.fonts.body }}>
                Offline — AI insights require a connection
              </Text>
            </View>
          </Animated.View>
        )}

        <Animated.View entering={FadeInDown.delay(200).springify()}>
          <View className="bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-3 mb-4">
            <Text className="text-amber-400 text-xs text-center" style={{ fontFamily: clinicalTokens.fonts.body }}>
              AI-generated insights are for educational purposes only and do not constitute medical advice.
            </Text>
          </View>
        </Animated.View>

        <Animated.View entering={FadeInDown.delay(250).springify()}>
          <GlassPanel style={{ marginBottom: 12 }}>
            <Text className="text-gray-500 text-xs uppercase tracking-wider mb-2" style={{ fontFamily: clinicalTokens.fonts.body }}>
              Ask a clinical question
            </Text>
            <TextInput
              className="text-white text-sm min-h-[80px]"
              style={{ fontFamily: clinicalTokens.fonts.mono }}
              multiline
              textAlignVertical="top"
              placeholder="e.g., What are the key competencies for laparoscopic cholecystectomy?"
              placeholderTextColor="#666"
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                if (error) setError(null);
              }}
              maxLength={500}
              editable={!submitting && (quotaRemaining === null || quotaRemaining > 0)}
              accessibilityLabel="AI clinical reflection query"
            />
            <View className="flex-row justify-between items-center mt-2">
              <Text className="text-gray-400 text-xs" style={{ fontFamily: clinicalTokens.fonts.mono }}>
                {query.length}/500
              </Text>
              <TouchableOpacity
                className={`rounded-lg px-4 py-2 ${(quotaRemaining === null || quotaRemaining > 0) && !submitting ? 'bg-primary' : 'bg-gray-400'}`}
                onPress={handleSubmit}
                disabled={submitting || (quotaRemaining !== null && quotaRemaining <= 0)}
                accessibilityLabel="Submit AI query"
                accessibilityRole="button"
              >
                {submitting ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text className={`text-sm ${(quotaRemaining === null || quotaRemaining > 0) ? 'text-white' : 'text-gray-400'}`} style={{ fontFamily: clinicalTokens.fonts.heading }}>
                    Ask
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </GlassPanel>
        </Animated.View>

        {error && (
          <Animated.View entering={FadeIn.delay(200).springify()}>
            <View className="bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2 mb-4">
              <Text className="text-red-400 text-sm" style={{ fontFamily: clinicalTokens.fonts.body }}>{error}</Text>
            </View>
          </Animated.View>
        )}

        {response ? (
          <Animated.View entering={FadeInDown.delay(300).springify()}>
            <GlassPanel style={{ marginBottom: 12 }}>
              <Text className="text-[#007AFF] text-xs uppercase tracking-wider mb-2" style={{ fontFamily: clinicalTokens.fonts.body }}>Response</Text>
              <Text className="text-gray-200 text-sm" style={{ fontFamily: clinicalTokens.fonts.mono }}>
                {response}
              </Text>
            </GlassPanel>
          </Animated.View>
        ) : null}

        {quotaRemaining !== null && quotaRemaining <= 0 && !response && (
          <Animated.View entering={FadeIn.delay(350).springify()}>
            <View className="items-center py-8">
              <Text className="text-gray-500 text-center" style={{ fontFamily: clinicalTokens.fonts.body }}>
                You have reached your daily query limit. Insights will reset tomorrow.
              </Text>
            </View>
          </Animated.View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
    </ScreenWrapper>
  );
}