import '../global.css';

import React, { useEffect, useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ToastAndroid,
  Platform,
  Alert,
  Linking,
  AppState,
  type AppStateStatus,
} from 'react-native';
import { Stack, useRouter, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { Ionicons } from '@expo/vector-icons';
import { clinicalTokens } from '@elogbook/shared';
import { usePreventScreenCapture, onScreenshotAttempt } from '../lib/screenshot-guard';
import { useSyncInit } from '../lib/sync';
import { parseDeepLink, navigateToDeepLink } from '../lib/linking';
import { registerNotificationHandler, handleColdStartNotification } from '../lib/notification-handler';
import { registerPushToken, configureForegroundNotifications, clearBadge, unregisterPushToken } from '../lib/push';
import { useAuthGuard } from '../lib/auth-guard';
import {
  getEffectiveSkipWindow,
  clearBiometricAuthCache,
} from '../lib/biometric-auth';
import { BiometricGate } from '../components/BiometricGate';
import { supabase } from '../lib/supabase';
import { Sentry } from '../lib/sentry';
import { syncService } from '../lib/sync';
import { bootSession, requireFreshCapability, resetSessionForTests, getSession } from '../lib/session';
import { disposeAccountContext } from '../lib/session-disposal';
import { clearTelemetryIdentity } from '../lib/production/telemetry';
import { logInfo, logWarn } from '../lib/logger';
import { guardDeepLink } from '../lib/route-guard';
import { ThemeProvider, useTheme } from '../lib/theme';
import { RemoteConfigProvider } from '../lib/remote-config-context';
import { AppControlGate } from '../components/AppControlGate';
import { MfaGate } from '../components/MfaGate';
import { roleRequiresMfa } from '../lib/mfa';
import { statusBarStyleFor } from '../lib/design-tokens';

// Font assets
import OutfitRegular from '../assets/fonts/Outfit-Regular.ttf';
import OutfitBold from '../assets/fonts/Outfit-Bold.ttf';
import OutfitSemiBold from '../assets/fonts/Outfit-SemiBold.ttf';
import InterRegular from '../assets/fonts/Inter-Regular.ttf';
import InterMedium from '../assets/fonts/Inter-Medium.ttf';
import InterSemiBold from '../assets/fonts/Inter-SemiBold.ttf';
import GeistMonoRegular from '../assets/fonts/GeistMono-Regular.ttf';
import GeistMonoMedium from '../assets/fonts/GeistMono-Medium.ttf';

// ── Error Boundary ────────────────────────────────────────────────────────

interface ErrorBoundaryProps { children: React.ReactNode; }
interface ErrorBoundaryState { hasError: boolean; error: Error | null; }

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    Sentry.captureException(error, { extra: { componentStack: errorInfo.componentStack ?? '' } });
  }
  reset = () => this.setState({ hasError: false, error: null });
  render() {
    if (this.state.hasError && this.state.error) {
      return (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: clinicalTokens.colors.backdrop.dark, paddingHorizontal: 24 }}>
          <Ionicons name="warning" size={48} color={clinicalTokens.colors.danger.DEFAULT} />
          <Text style={{ fontSize: 20, fontWeight: '600', color: clinicalTokens.colors.text.primary, marginTop: 16, marginBottom: 8 }}>Something went wrong</Text>
          <Text style={{ fontSize: 14, color: clinicalTokens.colors.text.muted, textAlign: 'center', marginBottom: 24 }}>An unexpected error occurred. Please try again.</Text>
          <TouchableOpacity onPress={this.reset} style={{ paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12, backgroundColor: clinicalTokens.colors.primary.DEFAULT }}>
            <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '600' }}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

// ── Screenshot Guard ──────────────────────────────────────────────────────

function ScreenshotAwareLayout({ children }: { children: React.ReactNode }) {
  usePreventScreenCapture();
  useEffect(() => {
    const off = onScreenshotAttempt(() => {
      const msg = 'Screenshots are disabled to protect patient data.';
      if (Platform.OS === 'android') {
        ToastAndroid.show(msg, ToastAndroid.LONG);
      } else {
        Alert.alert('Screenshots blocked', msg);
      }
    });
    return () => off();
  }, []);
  return <>{children}</>;
}

// ── Root Layout ───────────────────────────────────────────────────────────

function ThemedStatusBar() {
  const { mode } = useTheme();
  return <StatusBar style={statusBarStyleFor(mode)} />;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    'Outfit': OutfitRegular,
    'Outfit-Bold': OutfitBold,
    'Outfit-SemiBold': OutfitSemiBold,
    'Inter': InterRegular,
    'Inter-Medium': InterMedium,
    'Inter-SemiBold': InterSemiBold,
    'GeistMono': GeistMonoRegular,
    'GeistMono-Medium': GeistMonoMedium,
  });

  const { isAuthenticated, isLoading: authLoading } = useAuthGuard();
  const router = useRouter();
  const pathname = usePathname();

  // ── M1 authoritative session ──────────────────────────────────────
  // Boot resolves capability + full account context before protected
  // routes render. sessionReady gates the tab stack (never metadata).
  const [sessionReady, setSessionReady] = useState(false);
  const [mfaPassed, setMfaPassed] = useState(false);
  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      resetSessionForTests();
      setSessionReady(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const s = await bootSession(supabase as never);
        logInfo('session.boot', { state: s.state });
        if (!cancelled) setSessionReady(s.state === 'ready' || s.state === 'suspended');
      } catch {
        if (!cancelled) setSessionReady(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, isAuthenticated]);

  // A privileged role needs an AAL2 session, exactly like the web shell.
  // Reset on sign-out or when the boot barrier drops so another account
  // cannot inherit a previous user's verification.
  useEffect(() => {
    if (!sessionReady) setMfaPassed(false);
  }, [sessionReady]);

  // M1.3: sign-out disposal with real hooks (stop sync, wipe draft,
  // quarantine queue under old scope, clear telemetry + push identity).
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event) => {
      if (event !== 'SIGNED_OUT') return;
      try {
        await disposeAccountContext({
          stopWorkers: [() => syncService.stopPeriodicSync()],
          clearTelemetryIdentity: () => clearTelemetryIdentity(),
          rotatePushContext: () => {
            clearBadge().catch(() => undefined);
          },
        });
      } catch {
        // best-effort
      }
      setSessionReady(false);
      setMfaPassed(false);
      router.replace('/login');
    });
    return () => subscription?.unsubscribe?.();
  }, [router]);

  // ── Global session guard ────────────────────────────────────────
  // When the session expires (or is cleared), send the user to login
  // instead of leaving them on a silently-empty authenticated screen.
  useEffect(() => {
    if (authLoading || isAuthenticated) return;
    if (pathname === '/login') return;
    router.replace('/login');
  }, [authLoading, isAuthenticated, pathname, router]);

  // ── Biometric Gate ──────────────────────────────────────────────
  const [showBiometricGate, setShowBiometricGate] = useState(false);
  const lastBackgroundTime = useRef<number | null>(null);
  const skipWindowRef = useRef(30);

  useEffect(() => {
    (async () => { skipWindowRef.current = await getEffectiveSkipWindow(); })();
  }, []);

  useEffect(() => {
    const handleAppState = (nextState: AppStateStatus) => {
      if (nextState === 'background' || nextState === 'inactive') {
        lastBackgroundTime.current = Date.now();
      } else if (nextState === 'active') {
        const bgTime = lastBackgroundTime.current;
        lastBackgroundTime.current = null;
        if (bgTime !== null && isAuthenticated) {
          const elapsed = (Date.now() - bgTime) / 1000;
          if (elapsed >= skipWindowRef.current) {
            clearBiometricAuthCache();
            setShowBiometricGate(true);
          }
        }
        // M1: foreground capability refresh (expiry/suspension/tenant change).
        if (isAuthenticated) {
          requireFreshCapability(supabase as never).catch(() => undefined);
        }
      }
    };
    const subscription = AppState.addEventListener('change', handleAppState);
    return () => subscription.remove();
  }, [isAuthenticated]);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) setShowBiometricGate(false);
  }, [authLoading, isAuthenticated]);

  const handleBiometricAuthed = useCallback(() => setShowBiometricGate(false), []);
  const handleBiometricFallback = useCallback(async () => {
    setShowBiometricGate(false);
    try { await unregisterPushToken(); } catch { /* best-effort */ }
    try { await supabase.auth.signOut(); } catch { /* best-effort */ }
    router.replace('/login');
  }, [router]);

  // ── Init ────────────────────────────────────────────────────────
  useSyncInit();

  // Single notification-navigation path: register tap/cold-start handlers
  // (M9 — the duplicate useNotificationNavigation hook is deleted in Task 8.6).
  useEffect(() => {
    const unsubscribe = registerNotificationHandler();
    handleColdStartNotification();
    return unsubscribe;
  }, []);

  // Register the device push token once authenticated.
  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    configureForegroundNotifications();
    registerPushToken().catch(() => undefined);
    clearBadge();
  }, [authLoading, isAuthenticated]);

  useEffect(() => {
    const handler = ({ url }: { url: string }) => {
      // N1: deep links pass the centralized guard (admin/denied targets refused).
      const verdict = guardDeepLink(url, getSession().capability);
      if (!verdict.allowed) {
        logWarn('deeplink.denied', { reason: verdict.reason ?? 'denied' });
        return;
      }
      const route = parseDeepLink(url);
      if (route) navigateToDeepLink(route);
    };
    const subscription = Linking.addEventListener('url', handler);
    return () => subscription.remove();
  }, []);

  if (!fontsLoaded) return null;

  // M1 boot barrier: authenticated users wait for the capability-backed
  // session (never render protected routes on session presence alone).
  if (!authLoading && isAuthenticated && !sessionReady) {
    return (
      <SafeAreaProvider>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: clinicalTokens.colors.backdrop.dark }}>
          <Text style={{ fontSize: 14, color: clinicalTokens.colors.text.muted }}>Verifying session…</Text>
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <RemoteConfigProvider>
          <SafeAreaProvider>
            <ThemedStatusBar />
            <ScreenshotAwareLayout>
              <AppControlGate>
                {roleRequiresMfa(getSession().capability?.role) && !mfaPassed ? (
                  <MfaGate
                    onVerified={() => {
                      setMfaPassed(true);
                      requireFreshCapability(supabase as never).catch(() => undefined);
                    }}
                  />
                ) : (
                  <Stack
                    screenOptions={{
                      headerShown: false,
                      animation: 'fade',
                      animationDuration: 200,
                    }}
                  >
                    <Stack.Screen name="login" />
                    <Stack.Screen name="consent" />
                    <Stack.Screen name="profile-edit" />
                    <Stack.Screen name="evaluation-detail" />
                    <Stack.Screen name="(tabs)" />
                  </Stack>
                )}
              </AppControlGate>
            </ScreenshotAwareLayout>

            {!authLoading && (
              <BiometricGate
                visible={showBiometricGate}
                onAuthenticated={handleBiometricAuthed}
                onFallbackToPasscode={handleBiometricFallback}
              />
            )}
          </SafeAreaProvider>
        </RemoteConfigProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
