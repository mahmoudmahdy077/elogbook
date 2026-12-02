import { useState, useEffect, useCallback } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert, Linking, Switch } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../../lib/supabase';

import { getRoleFromAuth } from '../../lib/auth-guard';
import { useRemoteConfig } from '../../lib/remote-config-context';
import { mobileApiBase } from '../../lib/mobile-api';
import * as Notifications from 'expo-notifications';
import { requestNotificationPermission, registerPushToken, unregisterPushToken } from '../../lib/push';
import { useTheme } from '../../lib/theme';
import type { ThemeMode } from '../../lib/design-tokens';
import { clinicalTokens } from '@elogbook/shared';
import type { UserRole } from '@elogbook/shared';
import ScreenWrapper from '../../components/ScreenWrapper';
import { paletteFor } from '../../lib/ui/screen-theme';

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
    .split(/[_\s]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

const sheet = (p: ReturnType<typeof paletteFor>) => ({
  backgroundColor: p.sheet,
  borderColor: p.rule,
  borderWidth: 1,
  borderRadius: 14,
  padding: 15,
  marginBottom: 10,
});

const sectionLabel = (p: ReturnType<typeof paletteFor>) => ({
  fontFamily: clinicalTokens.fonts.body,
  fontSize: 12,
  fontWeight: '500' as const,
  color: p.quiet,
  marginBottom: 6,
});

function InfoRow({ label, value, mono, p, last }: {
  label: string;
  value: string;
  mono?: boolean;
  p: ReturnType<typeof paletteFor>;
  last?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: 16,
        paddingVertical: 10,
        borderBottomWidth: last ? 0 : 1,
        borderColor: p.rule,
      }}
    >
      <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, color: p.muted }}>{label}</Text>
      <Text
        style={{
          fontFamily: mono ? clinicalTokens.fonts.mono : clinicalTokens.fonts.body,
          fontSize: mono ? 12 : 14,
          color: p.ink,
          flexShrink: 1,
          textAlign: 'right',
        }}
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  );
}

/** Support-facing build and tenant identity (web-controlled). */
function AboutSection() {
  const { institutionName, appVersion, tenantId } = useRemoteConfig();
  const p = paletteFor(useTheme().mode);
  return (
    <View style={sheet(p)}>
      <Text style={sectionLabel(p)}>About</Text>
      <InfoRow p={p} label="Organisation" value={institutionName ?? 'E-Logbook'} />
      <InfoRow p={p} label="App version" value={appVersion} mono />
      {__DEV__ && tenantId ? <InfoRow p={p} label="Tenant" value={tenantId} mono last /> : null}
      <View style={{ flexDirection: 'row', gap: 20, marginTop: 8 }}>
        <TouchableOpacity
          onPress={() => void Linking.openURL(`${mobileApiBase()}/privacy`)}
          accessibilityRole="link"
          accessibilityLabel="Privacy policy"
          style={{ minHeight: 36, justifyContent: 'center' }}
        >
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.accentText }}>Privacy</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => void Linking.openURL(`${mobileApiBase()}/terms`)}
          accessibilityRole="link"
          accessibilityLabel="Terms of service"
          style={{ minHeight: 36, justifyContent: 'center' }}
        >
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.accentText }}>Terms</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/** Push permission status + one-tap fix (also re-registers the device token). */
function NotificationSection() {
  const [granted, setGranted] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const p = paletteFor(useTheme().mode);

  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then((settings) => setGranted(settings.granted))
      .catch(() => setGranted(false));
  }, []);

  const toggle = async (next: boolean) => {
    if (busy) return;
    if (!next) {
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
    <View style={sheet(p)}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 15, fontWeight: '600', color: p.ink }}>
            Notifications
          </Text>
          <Text style={{ marginTop: 2, fontFamily: clinicalTokens.fonts.body, fontSize: 13, lineHeight: 19, color: p.muted }}>
            {granted === null
              ? 'Checking the device permission…'
              : granted
                ? 'On for case approvals and announcements.'
                : 'Off. Turn it on to hear about approvals.'}
          </Text>
          {granted === false && (
            <TouchableOpacity
              onPress={() => void Linking.openSettings()}
              accessibilityRole="button"
              accessibilityLabel="Open notification settings"
              style={{ marginTop: 4, minHeight: 36, justifyContent: 'center' }}
            >
              <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.accentText }}>
                Open device settings
              </Text>
            </TouchableOpacity>
          )}
        </View>
        {busy ? (
          <ActivityIndicator color={p.accentText} />
        ) : (
          <Switch
            value={granted === true}
            onValueChange={(next) => void toggle(next)}
            accessibilityLabel="Push notifications"
            trackColor={{ false: p.rule, true: p.accent }}
          />
        )}
      </View>
    </View>
  );
}

/** N7.2 appearance setting (persisted override, system fallback). */
function AppearanceSection() {
  const { override, setMode, mode } = useTheme();
  const p = paletteFor(mode);
  const options: Array<{ value: ThemeMode | null; label: string }> = [
    { value: null, label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];
  return (
    <View style={sheet(p)}>
      <Text style={sectionLabel(p)}>Appearance</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {options.map((o) => {
          const selected = override === o.value;
          return (
            <TouchableOpacity
              key={o.label}
              onPress={() => setMode(o.value)}
              accessibilityLabel={`Theme ${o.label}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              style={{
                flex: 1,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 10,
                borderWidth: 1,
                borderColor: selected ? p.accent : p.ruleStrong,
                backgroundColor: selected ? p.accentSoft : 'transparent',
              }}
            >
              <Text
                style={{
                  fontFamily: clinicalTokens.fonts.body,
                  fontSize: 14,
                  fontWeight: selected ? '600' : '400',
                  color: selected ? p.accentText : p.ink,
                }}
              >
                {o.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

export default function ProfileScreen() {
  const { mode } = useTheme();
  const p = paletteFor(mode);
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
      <ScreenWrapper title="Profile">
        <View style={{ alignItems: 'center', paddingTop: 64 }}>
          <ActivityIndicator color={p.accentText} size="large" />
        </View>
      </ScreenWrapper>
    );
  }

  if (loadError || !profile) {
    return (
      <ScreenWrapper title="Profile">
        <View style={{ alignItems: 'center', paddingTop: 56 }}>
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 15, color: p.muted, marginBottom: 16 }}>
            The profile could not be loaded.
          </Text>
          <TouchableOpacity
            onPress={loadProfile}
            accessibilityLabel="Retry loading profile"
            accessibilityRole="button"
            style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, borderRadius: 10, borderWidth: 1, borderColor: p.ruleStrong }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, color: p.ink }}>Try again</Text>
          </TouchableOpacity>
        </View>
      </ScreenWrapper>
    );
  }

  const initial = profile.full_name.charAt(0).toUpperCase();
  const roleLabel = titleCase(profile.role);
  const subscriptionTone =
    subscriptionStatus === 'active' ? p.success : subscriptionStatus === 'trialing' ? p.warning : p.danger;

  return (
    <ScreenWrapper title="Profile">
      <View style={{ alignItems: 'center', marginBottom: 24, marginTop: 4 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 36,
            backgroundColor: p.accent,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 28, fontWeight: '600', color: p.onAccent }}>
            {initial}
          </Text>
        </View>
        <Text
          style={{
            fontFamily: clinicalTokens.fonts.heading,
            fontSize: 22,
            fontWeight: '600',
            color: p.ink,
            marginTop: 12,
            textAlign: 'center',
          }}
        >
          {profile.full_name}
        </Text>
        <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, color: p.muted, marginTop: 2 }}>
          {roleLabel}
        </Text>
        {profile.specialty ? (
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: p.muted, marginTop: 2 }}>
            {profile.specialty}
          </Text>
        ) : null}
        <TouchableOpacity
          onPress={() => router.push('/profile-edit')}
          accessibilityRole="button"
          accessibilityLabel="Edit profile"
          style={{
            marginTop: 12,
            minHeight: 40,
            justifyContent: 'center',
            paddingHorizontal: 18,
            borderRadius: 20,
            borderWidth: 1,
            borderColor: p.ruleStrong,
          }}
        >
          <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, color: p.ink }}>Edit profile</Text>
        </TouchableOpacity>
      </View>

      {(plan || subscriptionStatus) && (
        <View style={sheet(p)}>
          <Text style={sectionLabel(p)}>Subscription</Text>
          {plan && (
            <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 17, fontWeight: '600', color: p.ink }}>
              {plan.name}
            </Text>
          )}
          {subscriptionStatus && (
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 13, color: subscriptionTone, marginTop: 2 }}>
              {titleCase(subscriptionStatus)}
            </Text>
          )}
          <TouchableOpacity
            onPress={async () => {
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
            style={{
              minHeight: 46,
              alignItems: 'center',
              justifyContent: 'center',
              marginTop: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: p.accent,
              backgroundColor: p.accentSoft,
            }}
          >
            <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 14, fontWeight: '500', color: p.accentText }}>
              Manage subscription
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={sheet(p)}>
        <Text style={sectionLabel(p)}>Account</Text>
        <InfoRow p={p} label="Role" value={roleLabel} />
        {profile.specialty ? <InfoRow p={p} label="Specialty" value={profile.specialty} /> : null}
        <InfoRow p={p} label="ID" value={profile.id.slice(0, 8)} mono last />
      </View>

      <AppearanceSection />
      <TouchableOpacity
        onPress={() => router.push('/consent')}
        accessibilityRole="button"
        accessibilityLabel="Open consent preferences"
        style={{
          ...sheet(p),
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: 52,
        }}
      >
        <Text style={{ fontFamily: clinicalTokens.fonts.body, fontSize: 15, color: p.ink }}>
          Consent preferences
        </Text>
        <Ionicons name="chevron-forward" size={18} color={p.quiet} />
      </TouchableOpacity>

      <NotificationSection />

      <AboutSection />

      <TouchableOpacity
        onPress={handleSignOut}
        accessibilityLabel="Sign out"
        accessibilityRole="button"
        style={{
          minHeight: 50,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 12,
          borderWidth: 1,
          borderColor: p.danger,
          marginBottom: 16,
        }}
      >
        <Text style={{ fontFamily: clinicalTokens.fonts.heading, fontSize: 15, fontWeight: '600', color: p.danger }}>
          Sign out
        </Text>
      </TouchableOpacity>
    </ScreenWrapper>
  );
}
