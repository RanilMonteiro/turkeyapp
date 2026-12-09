import { useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Image,
  ScrollView, Platform, useWindowDimensions,
  useColorScheme
} from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { LogOut, Menu, X } from 'lucide-react-native';
import { signOutAndUnregister } from '../lib/pushNotifications';
import { supabase } from '../lib/supabase';
import { useAccess } from '../context/AccessContext';
import Avatar from './Avatar';
import ApprovalCountBadge, { ALERT_RED } from './ApprovalBadge';
import {
  FEATURE_GROUP_LABELS, FEATURE_GROUP_ORDER, HOME_ICON, findActiveId,
} from '../constants/features';

const colors = {
  yellow: '#fbbf24',
  white: '#ffffff',
  black: '#000000',
  gray: {
    50: '#f8fafc',
    100: '#f1f5f9',
    200: '#e2e8f0',
    400: '#94a3b8',
    500: '#64748b',
    700: '#334155',
    800: '#1e293b',
    900: '#0f172a',
  }
};

// The sidebar no longer has its own hard-coded list per role. It shows
// exactly what constants/features.ts says this person may open (role +
// permissions), grouped into sections — so it always matches the
// dashboard cards. To change who sees a tab, edit features.ts.

type Props = {
  children: React.ReactNode;
};

export default function WebLayout({ children }: Props) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const { width } = useWindowDimensions();
  const isDark = useColorScheme() === 'dark';
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { role, fullName, avatarUrl, sidebarFeatures, homeRoute, pendingApprovals } = useAccess();
  const isWeb = Platform.OS === 'web';
  const isDesktop = width >= 768;

  const isAuthScreen =
    pathname.includes('auth') || pathname === '/' || pathname === '/login';

  // Only show sidebar on web desktop and when logged in
  if (!isWeb || !isDesktop || !role || !homeRoute || isAuthScreen) {
    return <>{children}</>;
  }

  const theme = {
    background: isDark ? '#0a0a0a' : colors.gray[50],
    sidebar: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    muted: isDark ? colors.gray[500] : colors.gray[400],
    topbar: isDark ? colors.gray[900] : colors.white,
  };

  const homeItem = {
    id: 'home',
    title: 'Dashboard',
    icon: HOME_ICON,
    route: homeRoute,
    alsoMatches: [] as string[],
  };

  const activeId = findActiveId(pathname, [homeItem, ...sidebarFeatures]);
  const activeItem = [homeItem, ...sidebarFeatures].find(i => i.id === activeId);

  const sections = FEATURE_GROUP_ORDER
    .map(group => ({
      label: FEATURE_GROUP_LABELS[group],
      items: sidebarFeatures.filter(f => f.group === group),
    }))
    .filter(section => section.items.length > 0);

  const displayName = fullName || '';
  const roleLabel = role === 'hr' ? 'HR' : role.charAt(0).toUpperCase() + role.slice(1);

  async function handleLogout() {
    await signOutAndUnregister();
    router.replace('/(auth)/login' as any);
  }

  function renderItem(item: { id: string; title: string; icon: any; route: string }) {
    const isActive = item.id === activeId;
    const alert = item.id === 'my-approvals' && pendingApprovals > 0;
    return (
      <TouchableOpacity
        key={item.id}
        style={[
          styles.navItem,
          isActive && { backgroundColor: `${colors.yellow}15` }
        ]}
        onPress={() => router.push(item.route as any)}
        activeOpacity={0.7}
      >
        <item.icon
          color={alert ? ALERT_RED : isActive ? colors.yellow : theme.muted}
          size={17}
        />
        <Text style={[
          styles.navLabel,
          {
            color: alert ? ALERT_RED : isActive ? colors.yellow : theme.subtext,
            fontWeight: isActive || alert ? '600' : '400',
          }
        ]}>
          {item.title}
        </Text>
        {alert && <ApprovalCountBadge count={pendingApprovals} />}
        {isActive && !alert && <View style={styles.activeDot} />}
      </TouchableOpacity>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>

      {/* Sidebar */}
      {sidebarOpen && (
        <View style={[styles.sidebar, { backgroundColor: theme.sidebar, borderRightColor: theme.border }]}>

          {/* Logo */}
          {/* Same logo + yellow lettering in both modes; the background follows the theme */}
          <View style={[styles.logoRow, { backgroundColor: theme.sidebar, borderBottomColor: theme.border }]}>
            <Image
              source={require('../assets/images/turnkey-logo.png')}
              style={styles.logoImage}
              resizeMode="contain"
            />
            <Text style={styles.logoName} numberOfLines={1}>TURNKEY</Text>
          </View>

          {/* User info */}
          <View style={[styles.userRow, { borderBottomColor: theme.border }]}>
            <TouchableOpacity onPress={() => router.push('/(app)/my-profile' as any)} activeOpacity={0.7}>
              <Avatar url={avatarUrl} name={displayName} size={40} />
            </TouchableOpacity>
            <View style={styles.userInfo}>
              <Text style={[styles.userName, { color: theme.text }]} numberOfLines={1}>
                {displayName}
              </Text>
              <View style={[styles.rolePill, { backgroundColor: `${colors.yellow}20` }]}>
                <Text style={[styles.rolePillText, { color: colors.yellow }]}>
                  {roleLabel}
                </Text>
              </View>
            </View>
          </View>

          {/* Nav */}
          <ScrollView style={styles.nav} showsVerticalScrollIndicator={false}>
            {renderItem(homeItem)}
            {sections.map(section => (
              <View key={section.label}>
                <Text style={[styles.navSection, { color: theme.muted }]}>{section.label}</Text>
                {section.items.map(renderItem)}
              </View>
            ))}
          </ScrollView>

          {/* Logout */}
          <TouchableOpacity
            style={[styles.logoutRow, { borderTopColor: theme.border }]}
            onPress={handleLogout}
          >
            <LogOut color={theme.muted} size={17} />
            <Text style={[styles.logoutText, { color: theme.subtext }]}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Main */}
      <View style={styles.main}>

        {/* Top bar */}
        <View style={[styles.topBar, { backgroundColor: theme.topbar, borderBottomColor: theme.border }]}>
          <TouchableOpacity
            style={styles.menuToggle}
            onPress={() => setSidebarOpen(!sidebarOpen)}
          >
            {sidebarOpen
              ? <X color={theme.muted} size={20} />
              : <Menu color={theme.muted} size={20} />
            }
          </TouchableOpacity>

          <Text style={[styles.pageTitle, { color: theme.text }]}>
            {activeItem?.title ?? 'Dashboard'}
          </Text>

          <View style={styles.topBarRight}>
            <TouchableOpacity onPress={() => router.push('/(app)/my-profile' as any)} activeOpacity={0.7}>
              <Avatar url={avatarUrl} name={displayName} size={34} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Content */}
        <View style={styles.content}>
          {children}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    minHeight: '100vh' as any,
  },
  sidebar: {
    width: 250,
    borderRightWidth: 1,
    flexDirection: 'column',
    minHeight: '100vh' as any,
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 18,
    paddingHorizontal: 20,
    gap: 14,
    borderBottomWidth: 1,
  },
  logoImage: { width: 44, height: 44 },
  logoName: {
    color: colors.yellow,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 4,
    flexShrink: 1,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 10,
    borderBottomWidth: 1,
  },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 17, fontWeight: '700' },
  userInfo: { flex: 1 },
  userName: { fontSize: 14, fontWeight: '600', marginBottom: 4 },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 20,
    alignSelf: 'flex-start',
  },
  rolePillText: { fontSize: 11, fontWeight: '600' },
  nav: { flex: 1, padding: 10 },
  navSection: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    paddingHorizontal: 8,
    paddingTop: 16,
    paddingBottom: 6,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 8,
    marginBottom: 2,
    gap: 10,
  },
  navLabel: { flex: 1, fontSize: 14 },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.yellow,
  },
  logoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 10,
    borderTopWidth: 1,
  },
  logoutText: { fontSize: 14 },
  main: { flex: 1, flexDirection: 'column' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderBottomWidth: 1,
    gap: 16,
  },
  menuToggle: { padding: 4 },
  pageTitle: { flex: 1, fontSize: 17, fontWeight: '700' },
  topBarRight: { flexDirection: 'row', alignItems: 'center' },
  topBarAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBarAvatarText: { fontSize: 15, fontWeight: '700' },
  content: { flex: 1 },
});