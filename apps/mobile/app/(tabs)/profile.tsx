import { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert, Linking, Switch } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';

import { getRoleFromAuth } from '../../lib/auth-guard';
import { useRemoteConfig } from '../../lib/remote-config-context';
import { mobileApiBase } from '../../lib/mobile-api';
import * as Notifications from 'expo-notifications';
import { requestNotificationPermission, registerPushToken, unregisterPushToken } from '../../lib/push';
import { useTheme } from '../../lib/theme';
import type { ThemeMode } from '../../lib/design-tokens';
import { NativeGlassPanel as GlassPanel } from '@elogbook/shared/components/native';
import { clinicalTokens } from '@elogbook/shared';
import type { UserRole } from '@elogbook/shared';
import ScreenWrapper from '../../components/ScreenWrapper';

interface ProfileData {
  id: string;
  full_name: string;
  role: UserRole;
  specialty: string | null;
  tenant_id: string;
}

interface PlanData {
  name: string;
  slug: string;
}

function titleCase(str: string): string {
  return str
    .split(/[_\\s]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

/** Support-facing build and tenant identity (web-controlled). */
function AboutSection() {
  const { institutionName, appVersion, tenantId } = useRemoteConfig();
  return (
    <Animated.View entering={FadeInDown.delay(250).springify()}>
      <GlassPanel style={{ marginBottom: 12 }}>
        <Text className="text-gray-500 text-xs uppercase tracking-wider mb-2" style={{ fontFamily: clinicalTokens.fonts.body }}>About</Text>
        <View className="flex-row justify-between py-1.5">
          <Text style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>Organisation</Text>
          <Text style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.primary }}>
            {institutionName ?? 'E-Logbook'}
          </Text>
        </View>
        <View className="flex-row justify-between py-1.5">
          <Text style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>App version</Text>
          <Text style={{ fontFamily: clinicalTokens.fonts.mono, color: clinicalTokens.colors.text.primary }}>{appVersion}</Text>
        </View>
        {__DEV__ && tenantId ? (
          <View className="flex-row justify-between py-1.5">
            <Text style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>Tenant</Text>
            <Text style={{ fontFamily: clinicalTokens.fonts.mono, color: clinicalTokens.colors.text.muted, fontSize: 11 }}>{tenantId}</Text>
          </View>
        ) : null}
        <View className="flex-row gap-5 mt-3">
          <TouchableOpacity
            onPress={() => void Linking.openURL(`${mobileApiBase()}/privacy`)}
            accessibilityRole="link"
            accessibilityLabel="Privacy policy"
            style={{ minHeight: 32, justifyContent: 'center' }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: clinicalTokens.colors.primary.DEFAULT }}>Privacy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void Linking.openURL(`${mobileApiBase()}/terms`)}
            accessibilityRole="link"
            accessibilityLabel="Terms of service"
            style={{ minHeight: 32, justifyContent: 'center' }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: clinicalTokens.colors.primary.DEFAULT }}>Terms</Text>
          </TouchableOpacity>
        </View>
      </GlassPanel>
    </Animated.View>
  );
}

/** Push permission status + one-tap fix (also re-registers the device token). */
function NotificationSection() {
  const [granted, setGranted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then((settings) => setGranted(settings.granted))
      .catch(() => setGranted(false));
  }, []);

  const toggle = async (next: boolean) => {
    if (busy) return;
    if (!next) {
      // The OS only revokes in Settings; send the user there.
      void Linking.openSettings();
      return;
    }
    setBusy(true);
    const allowed = await requestNotificationPermission();
    if (allowed) {
      const result = await registerPushToken();
      setGranted(result.ok);
    } else {
      setGranted(false);
    }
    setBusy(false);
  };

  return (
    <GlassPanel style={{ marginBottom: 12 }}>
      <View className="flex-row items-center justify-between">
        <View style={{ flex: 1, marginRight: 12 }}>
          <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontWeight: '600', color: clinicalTokens.colors.text.primary }}>
            Notifications
          </Text>
          <Text style={{ marginTop: 2, fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: clinicalTokens.colors.text.muted }}>
            {granted === null
              ? 'Checking…'
              : granted
                ? 'Push is on for case approvals and announcements.'
                : 'Push is off. Turn it on to hear about approvals.'}
          </Text>
          {granted === false && (
            <TouchableOpacity
              onPress={() => void Linking.openSettings()}
              accessibilityRole="button"
              accessibilityLabel="Open notification settings"
              style={{ marginTop: 4 }}
            >
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 12, color: clinicalTokens.colors.primary.DEFAULT }}>
                Open device settings
              </Text>
            </TouchableOpacity>
          )}
        </View>
        {busy ? (
          <ActivityIndicator color={clinicalTokens.colors.primary.DEFAULT} />
        ) : (
          <Switch
            value={granted === true}
            onValueChange={(next) => void toggle(next)}
            accessibilityLabel="Push notifications"
            trackColor={{ true: clinicalTokens.colors.primary.DEFAULT }}
          />
        )}
      </View>
    </GlassPanel>
  );
}

/** N7.2 appearance setting (persisted override, system fallback). */
function AppearanceSection() {
  const { override, setMode } = useTheme();
  const options: Array<{ value: ThemeMode | null; label: string }> = [
    { value: null, label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];
  return (
    <Animated.View entering={FadeInDown.delay(225).springify()}>
      <GlassPanel style={{ marginBottom: 12 }}>
        <Text className="text-gray-500 text-xs uppercase tracking-wider mb-2" style={{ fontFamily: clinicalTokens.fonts.body }}>Appearance</Text>
        <View className="flex-row gap-2">
          {options.map((o) => (
            <TouchableOpacity
              key={o.label}
              onPress={() => setMode(o.value)}
              accessibilityLabel={`Theme ${o.label}`}
              accessibilityRole="button"
              accessibilityState={{ selected: override === o.value }}
              className="flex-1 rounded-lg py-2.5 items-center border"
              style={{
                borderColor: override === o.value ? clinicalTokens.colors.primary.DEFAULT : clinicalTokens.colors.border.DEFAULT,
                backgroundColor: override === o.value ? 'rgba(0, 122, 255, 0.10)' : 'transparent',
              }}
            >
              <Text style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.primary }}>{o.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </GlassPanel>
    </Animated.View>
  );
}

export default function ProfileScreen() {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [plan, setPlan] = useState<PlanData | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setLoadError(false);

    try {
      // First try to read from JWT metadata (fast, no DB query)
      const { role, fullName, tenantId } = await getRoleFromAuth();

      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setLoading(false);
        return;
      }

      // Build profile from JWT metadata with DB fallback for specialty.
      // Use app_metadata.profile_id (the profiles row id), not user.id.
      const profileId = (user.app_metadata?.profile_id as string | null) ?? null;

      if (role && fullName && tenantId) {
        setProfile({
          id: profileId ?? '',
          full_name: fullName,
          role,
          specialty: null,
          tenant_id: tenantId,
        });

        // Try to get specialty from profiles table (non-critical, best-effort)
        try {
          const { data: dbProfile } = await supabase
            .from('profiles')
            .select('specialty, id')
            .eq('user_id', user.id)
            .limit(1)
            .maybeSingle();

          if (dbProfile) {
            setProfile((prev) =>
              prev ? { ...prev, specialty: dbProfile.specialty, id: dbProfile.id } : prev
            );
          }
        } catch {
          // Non-critical — JWT already has basic profile data
        }

        // Load subscription data (non-critical)
        try {
          const { data: tenant } = await supabase
            .from('tenants')
            .select('plan_id')
            .eq('id', tenantId)
            .maybeSingle();

          if (tenant?.plan_id) {
            const { data: planData } = await supabase
              .from('subscription_plans')
              .select('name, slug')
              .eq('id', tenant.plan_id)
              .maybeSingle();

            if (planData) {
              setPlan(planData as PlanData);
            }
          }

          const { data: subscription } = await supabase
            .from('subscriptions')
            .select('status')
            .eq('tenant_id', tenantId)
            .maybeSingle();

          if (subscription) {
            setSubscriptionStatus(subscription.status as string);
          }
        } catch {
          // Subscription data is non-critical
        }

        setLoading(false);
        return;
      }

      // Fallback: direct DB query (may fail due to RLS bug)
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, specialty, tenant_id')
        .eq('user_id', user.id)
        .single();

      if (error || !data) {
        setLoadError(true);
        setLoading(false);
        return;
      }

      const profileData = data as unknown as ProfileData;
      setProfile(profileData);

      const { data: tenant } = await supabase
        .from('tenants')
        .select('plan_id')
        .eq('id', profileData.tenant_id)
        .maybeSingle();

      if (tenant?.plan_id) {
        const { data: planData } = await supabase
          .from('subscription_plans')
          .select('name, slug')
          .eq('id', tenant.plan_id)
          .maybeSingle();

        if (planData) {
          setPlan(planData as PlanData);
        }
      }

      const { data: subscription } = await supabase
        .from('subscriptions')
        .select('status')
        .eq('tenant_id', profileData.tenant_id)
        .maybeSingle();

      if (subscription) {
        setSubscriptionStatus(subscription.status as string);
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile]),
  );

  const handleSignOut = async () => {
    await unregisterPushToken();
    await supabase.auth.signOut();
    router.replace('/login');
  };

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center" style={{ backgroundColor: clinicalTokens.colors.backdrop.dark }}>
        <ActivityIndicator color={clinicalTokens.colors.primary.DEFAULT} size="large" />
      </View>
    );
  }

  if (loadError || !profile) {
    return (
      <View className="flex-1 items-center justify-center px-4" style={{ backgroundColor: clinicalTokens.colors.backdrop.dark }}>
        <Text className="text-gray-500 mb-4" style={{ fontFamily: clinicalTokens.fonts.body }}>Unable to load profile.</Text>
        <TouchableOpacity
          className="bg-primary px-6 py-2 rounded-lg"
          onPress={loadProfile}
          accessibilityLabel="Retry loading profile"
          accessibilityRole="button"
        >
          <Text className="text-white" style={{ fontFamily: clinicalTokens.fonts.heading }}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const initial = profile.full_name.charAt(0).toUpperCase();

  return (
    <ScreenWrapper title="Profile">
      {/* Avatar & Name */}
      <Animated.View entering={FadeIn.delay(100).springify()}>
        <View className="items-center mb-8 mt-2">
        <View className="w-20 h-20 rounded-full bg-primary items-center justify-center mb-4">
          <Text className="text-white text-3xl" style={{ fontFamily: clinicalTokens.fonts.heading }}>{initial}</Text>
        </View>
        <Text className="text-xl" style={{ fontFamily: clinicalTokens.fonts.heading, fontWeight: '600', color: clinicalTokens.colors.text.primary }}>
          {profile.full_name}
        </Text>
        <Text className="mt-1" style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>
          {titleCase(profile.role)}
        </Text>
        {profile.specialty && (
          <Text className="mt-1" style={{ fontFamily: clinicalTokens.fonts.mono, color: clinicalTokens.colors.primary.DEFAULT }}>
            {profile.specialty}
          </Text>
        )}
        <TouchableOpacity
          onPress={() => router.push('/profile-edit')}
          accessibilityRole="button"
          accessibilityLabel="Edit profile"
          style={{
            marginTop: 10,
            paddingHorizontal: 14,
            paddingVertical: 7,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: clinicalTokens.colors.primary.DEFAULT,
          }}
        >
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: clinicalTokens.colors.primary.DEFAULT }}>
            Edit profile
          </Text>
        </TouchableOpacity>
      </View>
      </Animated.View>

      {/* Subscription */}
      {(plan || subscriptionStatus) && (
        <Animated.View entering={FadeInDown.delay(150).springify()}>
          <GlassPanel style={{ marginBottom: 12 }}>
          <Text className="text-gray-500 text-xs uppercase tracking-wider mb-2" style={{ fontFamily: clinicalTokens.fonts.body }}>Subscription</Text>
          {plan && (
            <Text style={{ fontFamily: clinicalTokens.fonts.heading, color: clinicalTokens.colors.text.primary }}>{plan.name}</Text>
          )}
          {subscriptionStatus && (
            <Text
              className="text-xs mt-1"
              style={{
                fontFamily: clinicalTokens.fonts.mono,
                color:
                  subscriptionStatus === 'active'
                    ? '#34C759'
                    : subscriptionStatus === 'trialing'
                      ? '#FF9500'
                      : '#FF3B30',
              }}
            >
              {titleCase(subscriptionStatus)}
            </Text>
          )}
          <TouchableOpacity
            className="mt-3 bg-primary/10 rounded-lg py-2.5 items-center border border-primary/30"
            onPress={async () => {
              // Real billing lives on the web app (Stripe portal via
              // create-portal-session edge function); deep-link to it.
              const webUrl = process.env.EXPO_PUBLIC_SITE_URL ?? 'https://elogbook-two.vercel.app';
              const url = `${webUrl}/dashboard`;
              try {
                const canOpen = await Linking.canOpenURL(url);
                if (canOpen) {
                  await Linking.openURL(url);
                } else {
                  Alert.alert('Open on web', `Manage your subscription at ${url}`);
                }
              } catch {
                Alert.alert('Open on web', `Manage your subscription at ${url}`);
              }
            }}
            accessibilityLabel="Manage subscription"
            accessibilityRole="button"
          >
            <Text className="text-primary text-sm" style={{ fontFamily: clinicalTokens.fonts.heading }}>Manage Subscription</Text>
          </TouchableOpacity>
        </GlassPanel>
      </Animated.View>
      )}

      {/* Account Info */}
      <Animated.View entering={FadeInDown.delay(200).springify()}>
        <GlassPanel style={{ marginBottom: 12 }}>
        <Text className="text-gray-500 text-xs uppercase tracking-wider mb-2" style={{ fontFamily: clinicalTokens.fonts.body }}>Account</Text>
        <View className="flex-row justify-between py-2 border-b" style={{ borderColor: clinicalTokens.colors.border.DEFAULT }}>
          <Text className="text-sm" style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>Role</Text>
          <Text className="text-sm" style={{ fontFamily: clinicalTokens.fonts.mono, color: clinicalTokens.colors.text.primary }}>
            {titleCase(profile.role)}
          </Text>
        </View>
        {profile.specialty && (
          <View className="flex-row justify-between py-2 border-b" style={{ borderColor: clinicalTokens.colors.border.DEFAULT }}>
            <Text className="text-sm" style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>Specialty</Text>
            <Text className="text-sm" style={{ fontFamily: clinicalTokens.fonts.mono, color: clinicalTokens.colors.text.primary }}>
              {profile.specialty}
            </Text>
          </View>
        )}
        <View className="flex-row justify-between py-2">
          <Text className="text-sm" style={{ fontFamily: clinicalTokens.fonts.body, color: clinicalTokens.colors.text.muted }}>ID</Text>
          <Text className="text-xs" style={{ fontFamily: clinicalTokens.fonts.mono, color: clinicalTokens.colors.text.muted }}>
            {profile.id.slice(0, 8)}...
          </Text>
        </View>
      </GlassPanel>
      </Animated.View>

      {/* Appearance (N7.2: persisted theme setting, system fallback) */}
      <AppearanceSection />
      <NotificationSection />
      <TouchableOpacity
        onPress={() => router.push('/consent')}
        accessibilityRole="button"
        accessibilityLabel="Open consent preferences"
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: 14,
          borderWidth: 1,
          borderColor: 'rgba(0,122,255,0.15)',
          paddingVertical: 16,
          paddingHorizontal: 16,
          marginBottom: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 15, color: clinicalTokens.colors.text.primary }}>
          Consent preferences
        </Text>
        <Ionicons name="chevron-forward" size={18} color={clinicalTokens.colors.text.muted} />
      </TouchableOpacity>
      <AboutSection />

      {/* Sign Out */}
      <Animated.View entering={FadeInDown.delay(250).springify()}>
        <TouchableOpacity
        className="bg-[#FF3B30]/15 rounded-xl py-4 items-center border border-red-600/40 mb-4"
        onPress={handleSignOut}
        accessibilityLabel="Sign out"
        accessibilityRole="button"
      >
        <Text className="text-red-400" style={{ fontFamily: clinicalTokens.fonts.heading }}>Sign Out</Text>
      </TouchableOpacity>
      </Animated.View>
    </ScreenWrapper>
  );
}
