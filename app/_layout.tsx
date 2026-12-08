import { Stack } from 'expo-router';
import { AccessProvider } from '../context/AccessContext';
import { useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';
import { registerPushToken } from '../lib/pushNotifications';
import WebLayout from '../components/WebLayout';
import { useColorScheme, Platform } from 'react-native';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export default function RootLayout() {
  const colorScheme = useColorScheme();

  useEffect(() => {
    if (Platform.OS === 'web') {
      const backgroundColor =
        colorScheme === 'dark' ? '#121212' : '#ffffff';

      document.documentElement.style.backgroundColor = backgroundColor;
      document.body.style.backgroundColor = backgroundColor;
    }
  }, [colorScheme]);

  // Save THIS phone's push token whenever someone is signed in: on app start
  // and straight after every login (a fresh login used to wait for an app restart).
  useEffect(() => {
    registerPushToken();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') registerPushToken();
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <AccessProvider>
      <WebLayout>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(auth)" />
          <Stack.Screen name="(app)" />
        </Stack>
      </WebLayout>
    </AccessProvider>
  );
}