import { useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  useColorScheme, RefreshControl, ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { Plus, ChevronDown, ChevronUp } from 'lucide-react-native';
import RequirePermission from '../../../../components/RequirePermission';
import OvertimeFormDetails from '../../../../components/OvertimeFormDetails';
import { supabase } from '../../../../lib/supabase';
import { fmtHours, calcHours } from '../../../../lib/callouts';
import { OtData, KIND_LABEL, STATUS_INFO, TrailStep, readOt } from '../../../../lib/overtimeForm';

// "OT Form" tab: start a new overtime form (private callout) and see the ones
// you already sent, with where each one is in the approval.

const colors = {
  yellow: '#fbbf24', white: '#ffffff', black: '#000000',
  gray: { 50: '#f8fafc', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};

type Sub = { id: string; status: string; submitted_at: string; ot: OtData | null };

function OvertimeList() {
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';
  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    muted: isDark ? colors.gray[500] : colors.gray[400],
  };

  const [subs, setSubs] = useState<Sub[]>([]);
  const [trail, setTrail] = useState<Record<string, TrailStep[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    const { data: u } = await supabase.auth.getUser();
    const { data } = await supabase
      .from('form_submissions')
      .select('id, status, submitted_at, form_data, template:template_id!inner(category)')
      .eq('employee_id', u.user?.id ?? '')
      .eq('template.category', 'overtime')
      .order('submitted_at', { ascending: false });

    const list: Sub[] = ((data as any[]) ?? []).map(r => ({ id: r.id, status: r.status, submitted_at: r.submitted_at, ot: readOt(r.form_data) }));
    setSubs(list);

    if (list.length) {
      const { data: t } = await supabase.rpc('get_overtime_trail', { p_submission_ids: list.map(l => l.id) });
      const m: Record<string, TrailStep[]> = {};
      for (const row of ((t as TrailStep[]) ?? [])) (m[row.submission_id] ||= []).push(row);
      setTrail(m);
    }
    setLoading(false);
    setRefreshing(false);
  }
  useFocusEffect(useCallback(() => { load(); }, []));

  // "Waiting on Roxanne" for the step that is up next
  function waitingOn(id: string, status: string) {
    if (status !== 'pending' && status !== 'in_review') return null;
    const next = (trail[id] ?? []).find(t => t.status === 'pending');
    return next ? `Waiting on ${next.approver_name ?? 'approver'}` : null;
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.body}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.yellow} />}
    >
      <TouchableOpacity style={styles.primary} activeOpacity={0.85} onPress={() => router.push('/(app)/callouts/(technician)/overtime-new' as any)}>
        <Plus color={colors.black} size={20} />
        <Text style={{ color: colors.black, fontWeight: '800', fontSize: 16 }}>New overtime form</Text>
      </TouchableOpacity>
      <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 19 }}>
        Use this for a private callout you arranged directly with the company.
      </Text>

      {loading ? <ActivityIndicator color={colors.yellow} style={{ marginTop: 30 }} /> : subs.length === 0 ? (
        <Text style={{ color: theme.muted, textAlign: 'center', marginTop: 30 }}>You haven't sent any overtime forms yet.</Text>
      ) : subs.map(s => {
        const info = STATUS_INFO[s.status] ?? { label: s.status, color: theme.muted };
        const isOpen = !!open[s.id];
        const h = s.ot ? calcHours(s.ot.overtime.start, s.ot.overtime.end) : null;
        const wait = waitingOn(s.id, s.status);
        return (
          <View key={s.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, borderLeftColor: info.color }]}>
            <TouchableOpacity activeOpacity={0.7} onPress={() => setOpen(o => ({ ...o, [s.id]: !o[s.id] }))} style={styles.head}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }} numberOfLines={1}>{s.ot?.client_name ?? 'Overtime form'}</Text>
                <Text style={{ color: theme.subtext, fontSize: 13 }} numberOfLines={1}>
                  {[s.ot?.site_name, s.ot?.date].filter(Boolean).join('  ·  ')}
                </Text>
                {s.ot && <Text style={{ color: theme.subtext, fontSize: 13 }}>{KIND_LABEL[s.ot.overtime.kind]} · {fmtHours(h)} · {s.ot.vehicles.length} vehicle{s.ot.vehicles.length === 1 ? '' : 's'}</Text>}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                  <View style={{ backgroundColor: `${info.color}22`, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3 }}>
                    <Text style={{ color: info.color, fontSize: 12, fontWeight: '800' }}>{info.label}</Text>
                  </View>
                  {!!wait && <Text style={{ color: theme.muted, fontSize: 12 }}>{wait}</Text>}
                </View>
              </View>
              {isOpen ? <ChevronUp color={theme.muted} size={20} /> : <ChevronDown color={theme.muted} size={20} />}
            </TouchableOpacity>
            {isOpen && s.ot && (
              <View style={{ paddingHorizontal: 14, paddingBottom: 14, borderTopWidth: 1, borderTopColor: theme.border }}>
                <OvertimeFormDetails ot={s.ot} trail={trail[s.id] ?? []} theme={theme} />
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

export default function Page() {
  return (
    <RequirePermission permission="view_callouts_tech" name="Overtime Form">
      <OvertimeList />
    </RequirePermission>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 12, paddingBottom: 40, width: '100%', maxWidth: 700, alignSelf: 'center' },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.yellow, borderRadius: 14, height: 52 },
  card: { borderWidth: 1, borderLeftWidth: 5, borderRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
});
