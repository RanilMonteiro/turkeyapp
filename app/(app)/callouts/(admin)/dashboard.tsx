import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, useColorScheme, RefreshControl,
  ActivityIndicator
} from 'react-native';
import { useRouter } from 'expo-router';
import { Plus, Clock, CheckCircle, User, MapPin, Calendar } from 'lucide-react-native';
import { supabase } from '../../../../lib/supabase';
import { formatTime } from '../../../../lib/formatTime';
import { useFocusEffect } from '@react-navigation/native';
import { useAccess } from '../../../../context/AccessContext';
import ResendCalloutModal from '../../../../components/ResendCalloutModal';
import { sentSummary } from '../../../../lib/resendCallout';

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

type Callout = {
  id: string;
  title: string;
  site_name: string;
  address: string;
  date: string;
  time: string;
  status: string;
  approved: boolean | null;
  branch_ids: string[] | null;
  resend_count: number | null;
  last_sent_at: string | null;
  assigned_to: string | null;
  description: string | null;
  profiles: { full_name: string } | null;
};

export default function AdminCalloutsDashboard() {
  const router = useRouter();
  const { can } = useAccess();
  const [resendTarget, setResendTarget] = useState<Callout | null>(null);
  const isDark = useColorScheme() === 'dark';
  const [callouts, setCallouts] = useState<Callout[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    text: isDark ? colors.white : colors.gray[800],
    subtext: isDark ? colors.gray[400] : colors.gray[500],
  };

  async function fetchCallouts() {
    const { data, error } = await supabase
      .from('callouts')
      .select('*, profiles:assigned_to(full_name)')
      .order('created_at', { ascending: false });

    if (!error && data) setCallouts(data);
    setLoading(false);
    setRefreshing(false);
  }

  useFocusEffect(
    useCallback(() => {
      fetchCallouts();
    }, [])
  );

  const pending = callouts.filter(c => c.status === 'pending');
  const accepted = callouts.filter(c => c.status === 'accepted');
  const completed = callouts.filter(c => c.status === 'completed');
  const toApprove = completed.filter(c => !c.approved);
  // A completed callout is "awaiting approval" until an admin approves it.
  const statusKey = (c: Callout) =>
    c.status === 'completed' ? (c.approved ? 'approved' : 'awaiting') : c.status;

  function getStatusColor(status: string) {
    switch (status) {
      case 'pending': return '#f59e0b';
      case 'accepted': return '#3b82f6';
      case 'completed': return '#10b981';
      case 'approved': return '#10b981';
      case 'awaiting': return '#f59e0b';
      default: return colors.gray[400];
    }
  }

  function getStatusBg(status: string) {
    if (isDark) {
      switch (status) {
        case 'pending': return '#78350f';
        case 'accepted': return '#1e3a5f';
        case 'completed': return '#064e3b';
        case 'approved': return '#064e3b';
        case 'awaiting': return '#78350f';
        default: return colors.gray[800];
      }
    } else {
      switch (status) {
        case 'pending': return '#fef3c7';
        case 'accepted': return '#dbeafe';
        case 'completed': return '#d1fae5';
        case 'approved': return '#d1fae5';
        case 'awaiting': return '#fef3c7';
        default: return colors.gray[100];
      }
    }
  }

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={colors.yellow} size="large" />
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.background }]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); fetchCallouts(); }}
          tintColor={colors.yellow}
        />
      }
    >
      {/* Header */}
      <View style={[styles.header, { backgroundColor: theme.card }]}>
        <View>
          <Text style={[styles.greeting, { color: theme.subtext }]}>Admin</Text>
          <Text style={[styles.title, { color: isDark ? colors.yellow : colors.gray[800] }]}>
            Callouts
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addButton}
          onPress={() => router.push('/(app)/callouts/(admin)/new-callout' as any)}
        >
          <Plus color={colors.black} size={24} />
        </TouchableOpacity>
      </View>

      {/* Stats */}
      <View style={styles.statsRow}>
        <View style={[styles.statCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Clock color="#f59e0b" size={20} />
          <Text style={[styles.statValue, { color: theme.text }]}>{pending.length}</Text>
          <Text style={[styles.statLabel, { color: theme.subtext }]}>Pending</Text>
        </View>
        <View style={[styles.statCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <User color="#3b82f6" size={20} />
          <Text style={[styles.statValue, { color: theme.text }]}>{accepted.length}</Text>
          <Text style={[styles.statLabel, { color: theme.subtext }]}>Accepted</Text>
        </View>
        <View style={[styles.statCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <CheckCircle color="#10b981" size={20} />
          <Text style={[styles.statValue, { color: theme.text }]}>{completed.length}</Text>
          <Text style={[styles.statLabel, { color: theme.subtext }]}>Completed</Text>
        </View>
        {can('approve_callouts') && (
          <View style={[styles.statCard, { backgroundColor: theme.card, borderColor: toApprove.length ? '#f59e0b' : theme.border }]}>
            <CheckCircle color="#f59e0b" size={20} />
            <Text style={[styles.statValue, { color: theme.text }]}>{toApprove.length}</Text>
            <Text style={[styles.statLabel, { color: theme.subtext }]}>To approve</Text>
          </View>
        )}
      </View>

      {/* Callouts List */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>All Callouts</Text>

        {callouts.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.emptyText, { color: theme.subtext }]}>No callouts yet</Text>
            <Text style={[styles.emptyHint, { color: theme.subtext }]}>
              Tap + to create your first callout
            </Text>
          </View>
        ) : (
          callouts.map((callout) => (
            <TouchableOpacity
              key={callout.id}
              style={[styles.calloutCard, {
                backgroundColor: theme.card,
                borderColor: theme.border,
                borderLeftColor: getStatusColor(statusKey(callout)),
              }]}
              onPress={() => router.push(`/(app)/callouts/(admin)/callout/${callout.id}` as any)}
              activeOpacity={0.8}
            >
              <View style={styles.calloutHeader}>
                <Text style={[styles.calloutTitle, { color: theme.text }]} numberOfLines={1}>
                  {callout.title}
                </Text>
                <View style={[styles.statusBadge, { backgroundColor: getStatusBg(statusKey(callout)) }]}>
                  <Text style={[styles.statusText, { color: getStatusColor(statusKey(callout)) }]}>
                    {statusKey(callout) === 'awaiting' ? 'awaiting approval' : statusKey(callout)}
                  </Text>
                </View>
              </View>

              <Text style={[styles.calloutSite, { color: colors.yellow }]}>
                {callout.site_name}
              </Text>

              <View style={styles.detailRow}>
                <MapPin color={theme.subtext} size={14} />
                <Text style={[styles.calloutDetail, { color: theme.subtext }]} numberOfLines={1}>
                  {callout.address}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Calendar color={theme.subtext} size={14} />
                <Text style={[styles.calloutDetail, { color: theme.subtext }]}>
                  {callout.date} at {formatTime(callout.time)}
                </Text>
              </View>

              {callout.profiles && (
                <View style={styles.detailRow}>
                  <User color={theme.subtext} size={14} />
                  <Text style={[styles.calloutDetail, { color: theme.subtext }]}>
                    {callout.profiles.full_name}
                  </Text>
                </View>
              )}

              {callout.status === 'pending' && (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, gap: 10 }}>
                  <Text style={{ color: theme.subtext, fontSize: 12, flexShrink: 1 }}>
                    {sentSummary(callout.resend_count, callout.last_sent_at)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setResendTarget(callout)}
                    style={{ backgroundColor: colors.yellow, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 7 }}
                    activeOpacity={0.85}
                  >
                    <Text style={{ color: colors.black, fontWeight: '800', fontSize: 12 }}>Resend</Text>
                  </TouchableOpacity>
                </View>
              )}
            </TouchableOpacity>
          ))
        )}
      </View>
      <ResendCalloutModal
        visible={!!resendTarget}
        callout={resendTarget}
        isDark={isDark}
        onClose={() => setResendTarget(null)}
        onSent={fetchCallouts}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 24,
    paddingTop: 60,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  greeting: { fontSize: 14 },
  title: { fontSize: 28, fontWeight: 'bold' },
  addButton: {
    backgroundColor: colors.yellow,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsRow: {
    flexDirection: 'row',
    padding: 16,
    gap: 12,
  },
  statCard: {
    flex: 1,
    alignItems: 'center',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 4,
  },
  statValue: { fontSize: 24, fontWeight: 'bold' },
  statLabel: { fontSize: 12 },
  section: { padding: 16 },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  emptyCard: {
    padding: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyText: { fontSize: 16, fontWeight: '600', marginBottom: 8 },
  emptyHint: { fontSize: 14 },
  calloutCard: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderLeftWidth: 4,
    marginBottom: 12,
  },
  calloutHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  calloutTitle: { fontSize: 16, fontWeight: '600', flex: 1, marginRight: 8 },
  calloutSite: { fontSize: 14, fontWeight: '600', marginBottom: 6 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  calloutDetail: { fontSize: 13, flexShrink: 1 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  statusText: { fontSize: 12, fontWeight: '600' },
});