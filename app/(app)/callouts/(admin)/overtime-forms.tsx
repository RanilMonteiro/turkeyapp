import { useState, useCallback, useMemo } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, TextInput,
  useColorScheme, RefreshControl, ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { Search, X, ChevronDown, ChevronUp, Plus } from 'lucide-react-native';
import OvertimeFormDetails from '../../../../components/OvertimeFormDetails';
import { supabase } from '../../../../lib/supabase';
import { useAccess } from '../../../../context/AccessContext';
import { fmtHours, calcHours } from '../../../../lib/callouts';
import { OtData, KIND_LABEL, STATUS_INFO, TrailStep, readOt } from '../../../../lib/overtimeForm';

// Admin side: every overtime form (private callout) sent by technicians.
// Approving happens in the normal approval flow (My Approvals); this is the
// overview, with a shortcut for people who are allowed to approve.

const colors = {
  yellow: '#fbbf24', white: '#ffffff', black: '#000000',
  gray: { 50: '#f8fafc', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};

type Sub = { id: string; status: string; submitted_at: string; tech: string; ot: OtData | null };
type Filter = 'waiting' | 'approved' | 'declined' | 'all';

export default function OvertimeForms() {
  const router = useRouter();
  const { role } = useAccess();
  const isDark = useColorScheme() === 'dark';
  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    input: isDark ? colors.gray[800] : colors.gray[50],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    muted: isDark ? colors.gray[500] : colors.gray[400],
  };

  const [me, setMe] = useState('');
  const [subs, setSubs] = useState<Sub[]>([]);
  const [trail, setTrail] = useState<Record<string, TrailStep[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<Filter>('waiting');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    const { data: u } = await supabase.auth.getUser();
    setMe(u.user?.id ?? '');
    const { data } = await supabase
      .from('form_submissions')
      .select('id, status, submitted_at, form_data, employee:employee_id(full_name), template:template_id!inner(category)')
      .eq('template.category', 'overtime')
      .order('submitted_at', { ascending: false });

    const list: Sub[] = ((data as any[]) ?? []).map(r => ({
      id: r.id, status: r.status, submitted_at: r.submitted_at,
      tech: r.employee?.full_name ?? 'Technician', ot: readOt(r.form_data),
    }));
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

  const isWaiting = (s: Sub) => s.status === 'pending' || s.status === 'in_review';
  const counts = useMemo(() => ({
    waiting: subs.filter(isWaiting).length,
    approved: subs.filter(s => s.status === 'approved').length,
    declined: subs.filter(s => s.status === 'declined').length,
    all: subs.length,
  }), [subs]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return subs.filter(s => {
      if (filter === 'waiting' && !isWaiting(s)) return false;
      if (filter === 'approved' && s.status !== 'approved') return false;
      if (filter === 'declined' && s.status !== 'declined') return false;
      if (term) {
        const hay = [s.tech, s.ot?.client_name, s.ot?.site_name, s.ot?.tam_job_number, s.ot?.turnkey_invoice_number, s.ot?.client_reference_number]
          .filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [subs, filter, q]);

  // Who can action it: superuser / HR, or the approver whose turn it is
  const canReview = (s: Sub) => {
    if (!isWaiting(s)) return false;
    if (role === 'superuser' || role === 'hr') return true;
    return (trail[s.id] ?? []).some(t => t.approver_id === me && t.status === 'pending');
  };

  const chip = (on: boolean) => [styles.chip, { borderColor: on ? colors.yellow : theme.border, backgroundColor: on ? `${colors.yellow}20` : theme.card }];

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.yellow} />}
    >
      <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 19 }}>
        Overtime forms for private callouts, sent by technicians. They are approved through the normal approval chain, and once approved the hours count in the Overtime tab.
      </Text>

      <TouchableOpacity
        style={styles.fillBtn}
        activeOpacity={0.85}
        onPress={() => router.push('/(app)/callouts/(admin)/fill-overtime' as any)}
      >
        <Plus color={colors.black} size={18} />
        <Text style={{ color: colors.black, fontWeight: '800', fontSize: 15 }}>Fill in a form for a technician</Text>
      </TouchableOpacity>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {([['waiting', 'Waiting'], ['approved', 'Approved'], ['declined', 'Declined'], ['all', 'All']] as [Filter, string][]).map(([k, l]) => (
          <TouchableOpacity key={k} onPress={() => setFilter(k)} style={chip(filter === k)}>
            <Text style={{ color: filter === k ? colors.yellow : theme.text, fontSize: 13, fontWeight: '600' }}>{l} ({counts[k]})</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={[styles.search, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Search color={theme.muted} size={16} />
        <TextInput
          style={{ flex: 1, color: theme.text, fontSize: 14 }}
          placeholder="Search technician, client, site, job or invoice..." placeholderTextColor={theme.subtext}
          value={q} onChangeText={setQ}
        />
        {!!q && <TouchableOpacity onPress={() => setQ('')} hitSlop={8}><X color={theme.muted} size={16} /></TouchableOpacity>}
      </View>

      {loading ? <ActivityIndicator color={colors.yellow} style={{ marginTop: 30 }} /> : rows.length === 0 ? (
        <Text style={{ color: theme.muted, textAlign: 'center', marginTop: 30 }}>
          {subs.length === 0 ? 'No overtime forms have been sent yet.' : 'Nothing matches.'}
        </Text>
      ) : rows.map(s => {
        const info = STATUS_INFO[s.status] ?? { label: s.status, color: theme.muted };
        const isOpen = !!open[s.id];
        const h = s.ot ? calcHours(s.ot.overtime.start, s.ot.overtime.end) : null;
        const next = isWaiting(s) ? (trail[s.id] ?? []).find(t => t.status === 'pending') : null;
        return (
          <View key={s.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, borderLeftColor: info.color }]}>
            <TouchableOpacity activeOpacity={0.7} onPress={() => setOpen(o => ({ ...o, [s.id]: !o[s.id] }))} style={styles.head}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }} numberOfLines={1}>{s.tech}</Text>
                <Text style={{ color: theme.subtext, fontSize: 13 }} numberOfLines={1}>
                  {[s.ot?.client_name, s.ot?.site_name].filter(Boolean).join('  ·  ')}
                </Text>
                {s.ot && (
                  <Text style={{ color: theme.subtext, fontSize: 13 }}>
                    {s.ot.date}  ·  {KIND_LABEL[s.ot.overtime.kind]} {fmtHours(h)}
                  </Text>
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
                  <View style={{ backgroundColor: `${info.color}22`, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3 }}>
                    <Text style={{ color: info.color, fontSize: 12, fontWeight: '800' }}>{info.label}</Text>
                  </View>
                  {!!next && <Text style={{ color: theme.muted, fontSize: 12 }}>Waiting on {next.approver_name ?? 'approver'}</Text>}
                </View>
              </View>
              {isOpen ? <ChevronUp color={theme.muted} size={20} /> : <ChevronDown color={theme.muted} size={20} />}
            </TouchableOpacity>

            {isOpen && (
              <View style={{ paddingHorizontal: 14, paddingBottom: 14, borderTopWidth: 1, borderTopColor: theme.border }}>
                {s.ot
                  ? <OvertimeFormDetails ot={s.ot} trail={trail[s.id] ?? []} theme={theme} />
                  : <Text style={{ color: theme.muted, marginTop: 12 }}>This form has no details.</Text>}
                {canReview(s) && (
                  <TouchableOpacity
                    style={styles.reviewBtn}
                    onPress={() => router.push(`/(app)/hr/requests/${s.id}` as any)}
                  >
                    <Text style={{ color: colors.black, fontWeight: '800' }}>Review and approve</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 12, paddingBottom: 40, width: '100%', maxWidth: 800, alignSelf: 'center' },
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  card: { borderWidth: 1, borderLeftWidth: 5, borderRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  fillBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.yellow, borderRadius: 12, height: 48 },
  reviewBtn: { marginTop: 16, backgroundColor: colors.yellow, borderRadius: 12, height: 48, alignItems: 'center', justifyContent: 'center' },
});
