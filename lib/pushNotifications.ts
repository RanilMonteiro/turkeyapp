// Push tokens, one row per PHONE (not per person), so someone with the app on
// two phones is notified on both. Stored with the register_push_token() /
// unregister_push_token() database functions (see multi_device_push.sql).
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { supabase } from './supabase';

async function getThisPhonesToken(askPermission: boolean): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) return null;

  const { status: existing } = await Notifications.getPermissionsAsync();
  let status = existing;
  if (status !== 'granted' && askPermission) {
    status = (await Notifications.requestPermissionsAsync()).status;
  }
  if (status !== 'granted') return null;

  const projectId = (Constants.expoConfig as any)?.extra?.eas?.projectId ?? (Constants as any).easConfig?.projectId;
  const res = projectId
    ? await Notifications.getExpoPushTokenAsync({ projectId })
    : await Notifications.getExpoPushTokenAsync();
  return res.data ?? null;
}

// Call after sign-in and whenever the app opens while signed in.
export async function registerPushToken(): Promise<void> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) return;

    const token = await getThisPhonesToken(true);
    if (!token) return;

    const { error } = await supabase.rpc('register_push_token', {
      p_token: token,
      p_platform: Platform.OS,
      p_device_name: Device.deviceName ?? Device.modelName ?? null,
    });

    // Database function not installed yet (multi_device_push.sql not run):
    // fall back to the old single-token column so nothing breaks.
    if (error) {
      await supabase.from('profiles').update({ push_token: token }).eq('id', sessionData.session.user.id);
    }
  } catch (e) {
    console.log('Push registration failed:', e);
  }
}

// Call BEFORE signing out so this phone stops receiving that person's alerts.
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await getThisPhonesToken(false);
    if (!token) return;
    await supabase.rpc('unregister_push_token', { p_token: token });
  } catch (e) {
    console.log('Push unregister failed:', e);
  }
}

export async function signOutAndUnregister(): Promise<void> {
  await unregisterPushToken();
  await supabase.auth.signOut();
}
