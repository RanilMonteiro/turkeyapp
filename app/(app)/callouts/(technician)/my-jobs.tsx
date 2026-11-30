import { useState, useCallback, useMemo } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  useColorScheme, RefreshControl, ActivityIndicator,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Calendar, MapPin, Clock, ChevronDown, ChevronUp } from 'lucide-react-native';
import RequirePermission from '../../../../components/RequirePermission';
import { supabase } from '../../../../lib/supabase';
import { formatTime } from '../../../../lib/formatTime';
import { calcHours, fmtHours, monthKey, monthLabel, currentMonthKey, r2, weekdayName } from '../../../../lib/callouts';

// "My Jobs" — the technician's own history of completed callouts, saved by
// month. Approved callouts show the hours the admin confirmed.

const colors = {
  yellow: '#fbbf24', white: '#ffffff', black: '#000000',
  gray: { 50: '#f8fafc', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};

type Row = {
  id: string; title: string; site_name: string; date: string;
  time_in: string | null; time_out: string | null;
  approved: boolean | null; confirmed_hours: number | null; callout_slip_number: string | null;
};

function MyJobs() {
  const isDark = useColorScheme() === 'dark';
  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
  };

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  async function load() {
    const { data: u } = await supabase.auth.getUser();
    const { data } = await supabase
      .from('callouts')
      .select('id, title, site_name, date, time_in, time_out, approved, confirmed_hours, callout_slip_number')
      .eq('assigned_to', u.user?.id ?? '')
      .eq('status', 'completed')
      .order('date', { ascending: false });
    setRows((data as Row[]) ?? []);
    setLoading(false);
    setRefreshing(false);
  }
  useFocusEffect(useCallback(() => { load(); }, []));

  const hoursOf = (r: Row) => (r.approved ? r.confirmed_hours ?? calcHours(r.time_in, r.time_out) : calcHours(r.time_in, r.time_out)) ?? 0;

  const months = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) {
      const k = monthKey(r.date);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return [...m.entries()]; // already newest first
  }, [rows]);

  if (loading) {
    return <View style={[styles.centered, { backgroundColor: theme.background }]}><ActivityIndicator color={colors.yellow} size="large" /></View>;
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.yellow} />}
    >
      <View style={[styles.header, { backgroundColor: theme.card }]}>
        <Text style={[styles.greeting, { color: theme.subtext }]}>Technician</Text>
        <Text style={[styles.title, { color: isDark ? colors.yellow : '#1e293b' }]}>My Jobs</Text>
        <Text style={{ color: theme.subtext, fontSize: 13, marginTop: 4 }}>Your completed callouts, saved by month</Text>
      </View>

      {months.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.emptyText, { color: theme.subtext }]}>No completed callouts yet</Text>
          <Text style={{ color: theme.subtext, fontSize: 13 }}>Jobs you complete will be saved here.</Text>
        </View>
      ) : months.map(([key, list]) => {
        const approvedHrs = r2(list.filter(r => r.approved).reduce((t, r) => t + hoursOf(r), 0));
        const pendingN = list.filter(r => !r.approved).length;
        const isClosed = closed[key] ?? (key !== currentMonthKey() && months[0][0] !== key);
        return (
          <View key={key} style={{ paddingHorizontal: 16, marginTop: 16 }}>
            <TouchableOpacity
              onPress={() => setClosed(c => ({ ...c, [key]: !isClosed }))}
              style={[styles.monthHead, { backgroundColor: theme.card, borderColor: theme.border }]}
              activeOpacity={0.8}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.yellow, fontWeight: '800', fontSize: 16 }}>{monthLabel(key)}</Text>
                <Text style={{ color: theme.subtext, fontSize: 12, marginTop: 2 }}>
                  {list.length} callout{list.length === 1 ? '' : 's'}
                  {pendingN > 0 ? `  ·  ${pendingN} awaiting approval` : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', marginRight: 10 }}>
                <Text style={{ color: theme.text, fontWeight: '800', fontSize: 18 }}>{fmtHours(approvedHrs)}</Text>
                <Text style={{ color: theme.subtext, fontSize: 11 }}>approved</Text>
              </View>
              {isClosed ? <ChevronDown color={theme.subtext} size={18} /> : <ChevronUp color={theme.subtext} size={18} />}
            </TouchableOpacity>

            {!isClosed && list.map(r => (
              <View
                key={r.id}
                style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, borderLeftColor: r.approved ? '#10b981' : '#f59e0b' }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 15, flex: 1 }} numberOfLines={2}>{r.title}</Text>
                  <View style={[styles.badge, { backgroundColor: r.approved ? '#10b98120' : '#f59e0b20' }]}>
                    <Text style={{ color: r.approved ? '#10b981' : '#f59e0b', fontSize: 11, fontWeight: '700' }}>
                      {r.approved ? 'Approved' : 'Awaiting approval'}
                    </Text>
                  </View>
                </View>
                <Text style={{ color: colors.yellow, fontWeight: '600', fontSize: 13, marginTop: 2, marginBottom: 6 }}>{r.site_name}</Text>

                <View style={styles.line}><Calendar color={theme.subtext} size={13} /><Text style={[styles.detail, { color: theme.subtext }]}>{weekdayName(r.date)} {r.date}</Text></View>
                <View style={styles.line}><Clock color={theme.subtext} size={13} /><Text style={[styles.detail, { color: theme.subtext }]}>{formatTime(r.time_in)} → {formatTime(r.time_out)}</Text></View>
                {!!r.callout_slip_number && (
                  <View style={styles.line}><MapPin color={theme.subtext} size={13} /><Text style={[styles.detail, { color: theme.subtext }]}>Slip no. {r.callout_slip_number}</Text></View>
                )}
                <Text style={{ color: r.approved ? '#10b981' : theme.text, fontWeight: '800', fontSize: 16, marginTop: 6 }}>
                  {fmtHours(hoursOf(r))}
                  {!r.approved && <Text style={{ color: theme.subtext, fontWeight: '500', fontSize: 12 }}>  (not confirmed yet)</Text>}
                </Text>
              </View>
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { padding: 24, paddingTop: 24, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  greeting: { fontSize: 14 },
  title: { fontSize: 28, fontWeight: 'bold' },
  emptyCard: { margin: 16, padding: 48, borderRadius: 16, borderWidth: 1, alignItems: 'center', gap: 6 },
  emptyText: { fontSize: 16, fontWeight: '600' },
  monthHead: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: 1, marginBottom: 10 },
  card: { padding: 14, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, marginBottom: 10 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, alignSelf: 'flex-start' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 3 },
  detail: { fontSize: 13 },
});

export default function MyJobsScreen() {
  return (
    <RequirePermission permission="view_callouts_tech" name="My Jobs">
      <MyJobs />
    </RequirePermission>
  );
}
