// Push notification registration + foreground presentation for the
// approval lifecycle. Uses the push_tokens table (Task 6.1).
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabase';

export { notificationPayloadToBadgeIncrement } from './notification-payload';

export interface PushRegistration {
  ok: boolean;
  error: string | null;
}

export async function configureForegroundNotifications(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

export async function requestNotificationPermission(): Promise<boolean> {
  const settings = await Notifications.getPermissionsAsync();
  if (settings.granted) return true;
  if (!settings.canAskAgain) return false;
  const req = await Notifications.requestPermissionsAsync();
  return req.granted;
}

export async function registerPushToken(): Promise<PushRegistration> {
  try {
    const granted = await requestNotificationPermission();
    if (!granted) return { ok: false, error: 'permission denied' };

    const projectId = Constants.easConfig?.projectId;
    if (!projectId) return { ok: false, error: 'missing EAS project id' };

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenData.data;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'no session' };

    // register_push_token() moves the device token to this account after an
    // active-membership check. A raw upsert cannot: the token row belongs to
    // the previous account on the phone and the UPDATE policy denies it.
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const { error } = await supabase.rpc('register_push_token', {
      p_token: token,
      p_platform: platform,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'unknown' };
  }
}

export async function clearBadge(): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(0);
  } catch {
    // non-fatal
  }
}

/**
 * Sign-out hygiene: remove this device's token while the session can still
 * delete its own row. The next account on the phone registers the same token
 * through register_push_token(); this only stops notifications arriving
 * between sign-out and the next sign-in.
 */
export async function unregisterPushToken(): Promise<void> {
  try {
    const projectId = Constants.easConfig?.projectId;
    if (!projectId) return;
    const settings = await Notifications.getPermissionsAsync();
    if (!settings.granted) return;
    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenData.data;
    if (!token) return;
    await supabase.from('push_tokens').delete().eq('token', token);
  } catch {
    // best-effort: sign-out must not depend on push cleanup
  }
}
