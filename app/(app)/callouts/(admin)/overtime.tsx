import { useState, useCallback, useMemo } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  useColorScheme, ActivityIndicator, RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Download } from 'lucide-react-native';
import RequirePermission from '../../../../components/RequirePermission';
import { supabase } from '../../../../lib/supabase';
import { formatTime } from '../../../../lib/formatTime';
import { notify } from '../../../../lib/notify';
import { saveTextFile, csvRow } from '../../../../lib/exportFile';
import { readOt } from '../../../../lib/overtimeForm';
import {
  calcHours, fmtHours, r2, dayType, weekdayName, monthLabel, shiftMonth, currentMonthKey, DayType,
} from '../../../../lib/callouts';

// Month-end overtime: pick a month, see every technician who worked callouts,
// their approved hours (split weekday / Saturday / Sunday), and export it.
// Only APPROVED callouts count. Hours are the ones the admin confirmed.

const colors = {
  yellow: '#fbbf24', white: '#ffffff', black: '#000000',
  gray: { 50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};

type Row = {
  id: string; title: string; site_name: string; date: string;
  time_in: string | null; time_out: string | null; assigned_to: string | null;
  approved: boolean | null; confirmed_hours: number | null;
  invoice_number: string | null; callout_slip_number: string | null; tam_job_number: string | null;
  profiles: { full_name: string } | null;
  // 'form' = an approved Overtime Form (private callout); undefined = a normal callout
  source?: 'callout' | 'form';
  ot_kind?: DayType;
};

type Line = Row & { calc: number; counted: number; kind: DayType };

type Tech = {
  id: string; name: string; lines: Line[];
  approvedCount: number; approvedHours: number;
  weekday: number; saturday: number; sunday: number;
  pendingCount: number; pendingHours: number;
};

const DAY_LABEL: Record<DayType, string> = { weekday: 'Weekday', saturday: 'Saturday', sunday: 'Sunday' };

function Overtime() {
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';
  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    input: isDark ? colors.gray[800] : colors.gray[100],
    text: isDark ? colors.white : colors.gray[800],
    subtext: isDark ? colors.gray[400] : colors.gray[500],
  };

  const [month, setMonth] = useState(currentMonthKey());
  const [sort, setSort] = useState<'name' | 'hours'>('name');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [formsNote, setFormsNote] = useState<string | null>(null);

  const load = useCallback(async (key: string) => {
    const { data, error: err } = await supabase
      .from('callouts')
      .select('id, title, site_name, date, time_in, time_out, assigned_to, approved, confirmed_hours, invoice_number, callout_slip_number, tam_job_number, profiles:assigned_to(full_name)')
      .eq('status', 'completed')
      .gte('date', `${key}-01`)
      .lt('date', `${shiftMonth(key, 1)}-01`)
      .order('date', { ascending: true });
    // Approved Overtime Forms (private callouts) for the same month
    let formRows: Row[] = [];
    {
      const { data: subs, error: subErr } = await supabase
        .from('form_submissions')
        .select('id, employee_id, form_data, employee:employee_id(full_name), template:template_id!inner(category)')
        .eq('template.category', 'overtime')
        .eq('status', 'approved')
        .gte('form_data->_overtime->>date', `${key}-01`)
        .lt('form_data->_overtime->>date', `${shiftMonth(key, 1)}-01`);
      if (subErr) {
        setFormsNote('Approved overtime forms could not be loaded. Run supabase/overtime_form.sql in Supabase, then pull to refresh.');
      } else {
        setFormsNote(null);
        formRows = ((subs as any[]) ?? []).flatMap((r): Row[] => {
          const ot = readOt(r.form_data);
          if (!ot || !ot.date) return [];
          const hrs = ot.overtime?.hours ?? calcHours(ot.overtime?.start, ot.overtime?.end) ?? 0;
          return [{
            id: r.id,
            title: `Overtime form${ot.client_name ? ' · ' + ot.client_name : ''}`,
            site_name: ot.site_name || '',
            date: ot.date,
            time_in: ot.overtime?.start ?? null,
            time_out: ot.overtime?.end ?? null,
            assigned_to: r.employee_id,
            approved: true,
            confirmed_hours: hrs,
            invoice_number: ot.turnkey_invoice_number || null,
            callout_slip_number: null,
            tam_job_number: ot.tam_job_number || null,
            profiles: { full_name: r.employee?.full_name ?? `${ot.tech_first_name} ${ot.tech_surname}`.trim() },
            source: 'form',
            ot_kind: ot.overtime?.kind === 'saturday' ? 'saturday' : ot.overtime?.kind === 'sunday' ? 'sunday' : 'weekday',
          }];
        });
      }
    }

    if (err) {
      setError(err.message.includes('approved') || err.message.includes('confirmed_hours') || err.message.includes('callout_slip')
        ? 'Run supabase/callout_approval.sql in Supabase first, then pull to refresh.'
        : err.message);
      setRows(formRows);
    } else {
      setError(null);
      setRows([...(((data as unknown as Row[]) ?? [])), ...formRows]);
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(useCallback(() => { setLoading(true); load(month); }, [month, load]));

  const techs: Tech[] = useMemo(() => {
    const by = new Map<string, Tech>();
    for (const r of rows) {
      const id = r.assigned_to ?? 'unassigned';
      if (!by.has(id)) by.set(id, {
        id, name: r.profiles?.full_name ?? 'Unassigned', lines: [],
        approvedCount: 0, approvedHours: 0, weekday: 0, saturday: 0, sunday: 0, pendingCount: 0, pendingHours: 0,
      });
      const t = by.get(id)!;
      const calc = calcHours(r.time_in, r.time_out) ?? 0;
      const counted = r.approved ? (r.confirmed_hours ?? calc) : 0;
      const kind = r.source === 'form' && r.ot_kind ? r.ot_kind : dayType(r.date);
      t.lines.push({ ...r, calc, counted, kind });
      if (r.approved) {
        t.approvedCount++;
        t.approvedHours += counted;
        t[kind] += counted;
      } else {
        t.pendingCount++;
        t.pendingHours += calc;
      }
    }
    const list = [...by.values()].map(t => ({
      ...t,
      approvedHours: r2(t.approvedHours), weekday: r2(t.weekday), saturday: r2(t.saturday),
      sunday: r2(t.sunday), pendingHours: r2(t.pendingHours),
    }));
    list.sort((a, b) => sort === 'name'
      ? a.name.localeCompare(b.name)
      : b.approvedHours - a.approvedHours || a.name.localeCompare(b.name));
    return list;
  }, [rows, sort]);

  const totals = useMemo(() => ({
    hours: r2(techs.reduce((t, x) => t + x.approvedHours, 0)),
    approved: techs.reduce((t, x) => t + x.approvedCount, 0),
    pending: techs.reduce((t, x) => t + x.pendingCount, 0),
  }), [techs]);

  const slug = month;
  async function exportSummary() {
    if (!techs.length) { notify('Nothing to export', 'No completed callouts in this month.'); return; }
    const lines = [csvRow(['Technician', 'Month', 'Approved callouts', 'Approved hours', 'Weekday hours', 'Saturday hours', 'Sunday hours', 'Awaiting approval (callouts)', 'Awaiting approval (hours)'])];
    for (const t of techs) {
      lines.push(csvRow([t.name, monthLabel(month), t.approvedCount, t.approvedHours.toFixed(2), t.weekday.toFixed(2), t.saturday.toFixed(2), t.sunday.toFixed(2), t.pendingCount, t.pendingHours.toFixed(2)]));
    }
    lines.push(csvRow(['TOTAL', monthLabel(month), totals.approved, totals.hours.toFixed(2), '', '', '', totals.pending, '']));
    await saveTextFile(`callout-overtime-${slug}-summary.csv`, lines.join('\r\n'));
  }
  async function exportDetail() {
    if (!techs.length) { notify('Nothing to export', 'No completed callouts in this month.'); return; }
    const lines = [csvRow(['Technician', 'Date', 'Day', 'Day type', 'Site', 'Callout', 'Time in', 'Time out', 'Calculated hours', 'Confirmed hours', 'Counted hours', 'Invoice no.', 'Callout slip no.', 'TAM job no.', 'Status'])];
    for (const t of techs) for (const l of t.lines) {
      lines.push(csvRow([t.name, l.date, weekdayName(l.date), DAY_LABEL[l.kind], l.site_name, l.title, formatTime(l.time_in), formatTime(l.time_out),
        l.calc.toFixed(2), l.approved ? (l.confirmed_hours ?? l.calc).toFixed(2) : '', l.counted.toFixed(2),
        l.invoice_number ?? '', l.callout_slip_number ?? '', l.tam_job_number ?? '', l.approved ? (l.source === 'form' ? 'Approved (overtime form)' : 'Approved') : 'Awaiting approval']));
    }
    await saveTextFile(`callout-overtime-${slug}-detail.csv`, lines.join('\r\n'));
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ paddingBottom: 48, alignItems: 'center' }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(month); }} tintColor={colors.yellow} />}
    >
      <View style={{ width: '100%', maxWidth: 920 }}>
        <View style={[styles.header, { backgroundColor: theme.card }]}>
          <Text style={{ color: theme.subtext, fontSize: 14 }}>Admin</Text>
          <Text style={[styles.title, { color: isDark ? colors.yellow : colors.gray[800] }]}>Overtime</Text>
          <Text style={{ color: theme.subtext, fontSize: 13, marginTop: 4 }}>Approved callout hours per technician, per month</Text>
        </View>

        {/* Month picker */}
        <View style={[styles.monthBar, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <TouchableOpacity onPress={() => setMonth(shiftMonth(month, -1))} style={styles.arrow} hitSlop={10}>
            <ChevronLeft color={colors.yellow} size={24} />
          </TouchableOpacity>
          <View style={{ alignItems: 'center' }}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>{monthLabel(month)}</Text>
            {month !== currentMonthKey() && (
              <TouchableOpacity onPress={() => setMonth(currentMonthKey())}>
                <Text style={{ color: colors.yellow, fontSize: 12, fontWeight: '600' }}>Jump to this month</Text>
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity onPress={() => setMonth(shiftMonth(month, 1))} style={styles.arrow} hitSlop={10}>
            <ChevronRight color={colors.yellow} size={24} />
          </TouchableOpacity>
        </View>

        {error ? (
          <View style={[styles.box, { backgroundColor: theme.card, borderColor: '#ef4444' }]}>
            <Text style={{ color: '#ef4444', fontWeight: '700' }}>{error}</Text>
          </View>
        ) : loading ? (
          <ActivityIndicator color={colors.yellow} size="large" style={{ marginTop: 40 }} />
        ) : (
          <>
            {!!formsNote && (
              <View style={[styles.box, { backgroundColor: theme.card, borderColor: '#f59e0b' }]}>
                <Text style={{ color: '#f59e0b', fontWeight: '700' }}>{formsNote}</Text>
              </View>
            )}

            {/* Summary */}
            <View style={styles.statsRow}>
              <View style={[styles.stat, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text style={[styles.statValue, { color: '#10b981' }]}>{fmtHours(totals.hours)}</Text>
                <Text style={[styles.statLabel, { color: theme.subtext }]}>Approved hours</Text>
              </View>
              <View style={[styles.stat, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text style={[styles.statValue, { color: theme.text }]}>{techs.length}</Text>
                <Text style={[styles.statLabel, { color: theme.subtext }]}>Technicians</Text>
              </View>
              <View style={[styles.stat, { backgroundColor: theme.card, borderColor: totals.pending ? '#f59e0b' : theme.border }]}>
                <Text style={[styles.statValue, { color: totals.pending ? '#f59e0b' : theme.text }]}>{totals.pending}</Text>
                <Text style={[styles.statLabel, { color: theme.subtext }]}>To approve</Text>
              </View>
            </View>

            {/* Sort + export */}
            <View style={styles.toolbar}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {([['name', 'Name A–Z'], ['hours', 'Most hours']] as const).map(([k, l]) => (
                  <TouchableOpacity key={k} onPress={() => setSort(k)}
                    style={[styles.chip, { borderColor: sort === k ? colors.yellow : theme.border, backgroundColor: sort === k ? `${colors.yellow}20` : theme.card }]}>
                    <Text style={{ color: sort === k ? colors.yellow : theme.text, fontSize: 13, fontWeight: '600' }}>{l}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity onPress={exportSummary} style={styles.exportBtn}>
                  <Download color={colors.black} size={15} /><Text style={styles.exportText}>Summary</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={exportDetail} style={styles.exportBtn}>
                  <Download color={colors.black} size={15} /><Text style={styles.exportText}>Detail</Text>
                </TouchableOpacity>
              </View>
            </View>

            {techs.length === 0 ? (
              <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border, alignItems: 'center', padding: 40 }]}>
                <Text style={{ color: theme.subtext, fontWeight: '600' }}>No completed callouts in {monthLabel(month)}</Text>
              </View>
            ) : techs.map(t => {
              const isOpen = !!open[t.id];
              return (
                <View key={t.id} style={[styles.techCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <TouchableOpacity onPress={() => setOpen(o => ({ ...o, [t.id]: !isOpen }))} activeOpacity={0.8} style={{ padding: 14 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{t.name}</Text>
                        <Text style={{ color: theme.subtext, fontSize: 12, marginTop: 2 }}>
                          {t.approvedCount} approved callout{t.approvedCount === 1 ? '' : 's'}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', marginRight: 10 }}>
                        <Text style={{ color: '#10b981', fontSize: 20, fontWeight: '800' }}>{fmtHours(t.approvedHours)}</Text>
                      </View>
                      {isOpen ? <ChevronUp color={theme.subtext} size={18} /> : <ChevronDown color={theme.subtext} size={18} />}
                    </View>

                    <View style={styles.splitRow}>
                      {(['weekday', 'saturday', 'sunday'] as DayType[]).map(k => (
                        <View key={k} style={[styles.split, { backgroundColor: theme.input }]}>
                          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>{t[k].toFixed(2)} h</Text>
                          <Text style={{ color: theme.subtext, fontSize: 11 }}>{DAY_LABEL[k]}</Text>
                        </View>
                      ))}
                    </View>

                    {t.pendingCount > 0 && (
                      <Text style={{ color: '#f59e0b', fontSize: 12, fontWeight: '700', marginTop: 8 }}>
                        {t.pendingCount} callout{t.pendingCount === 1 ? '' : 's'} ({fmtHours(t.pendingHours)}) awaiting approval, not counted yet
                      </Text>
                    )}
                  </TouchableOpacity>

                  {isOpen && (
                    <View style={{ borderTopWidth: 1, borderTopColor: theme.border }}>
                      {t.lines.map(l => (
                        <TouchableOpacity
                          key={l.id}
                          onPress={() => router.push((l.source === 'form' ? '/(app)/callouts/(admin)/overtime-forms' : `/(app)/callouts/(admin)/callout/${l.id}`) as any)}
                          style={[styles.line, { borderBottomColor: theme.border }]}
                          activeOpacity={0.7}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }} numberOfLines={1}>{l.title}</Text>
                            <Text style={{ color: colors.yellow, fontSize: 12, fontWeight: '600' }} numberOfLines={1}>{l.site_name}</Text>
                            <Text style={{ color: theme.subtext, fontSize: 12, marginTop: 2 }}>
                              {weekdayName(l.date)} {l.date}  ·  {formatTime(l.time_in)} → {formatTime(l.time_out)}
                            </Text>
                            <Text style={{ color: theme.subtext, fontSize: 12 }}>
                              {l.source === 'form'
                                ? `Inv: ${l.invoice_number || '—'}   ·   TAM: ${l.tam_job_number || '—'}   ·   Overtime form`
                                : `Inv: ${l.invoice_number || '—'}   ·   Slip: ${l.callout_slip_number || '—'}`}
                            </Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            {l.approved ? (
                              <Text style={{ color: '#10b981', fontWeight: '800', fontSize: 15 }}>{fmtHours(l.counted)}</Text>
                            ) : (
                              <>
                                <Text style={{ color: '#f59e0b', fontWeight: '800', fontSize: 13 }}>Approve</Text>
                                <Text style={{ color: theme.subtext, fontSize: 11 }}>{fmtHours(l.calc)}</Text>
                              </>
                            )}
                            <Text style={{ color: theme.subtext, fontSize: 11 }}>{DAY_LABEL[l.kind]}</Text>
                          </View>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </View>
              );
            })}

            <Text style={{ color: theme.subtext, fontSize: 12, margin: 16, lineHeight: 18 }}>
              Only approved callouts count, using the hours confirmed at approval. Overtime forms count once the last approver has approved them, using the overtime type and times on the form. A callout belongs to the month and weekday it started on, even if it ran past midnight. Pay rates and public holidays are not applied.
            </Text>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: { padding: 24, paddingTop: 24, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  title: { fontSize: 28, fontWeight: 'bold' },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', margin: 16, marginBottom: 8, padding: 10, borderRadius: 14, borderWidth: 1 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  statsRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, marginTop: 8 },
  stat: { flex: 1, borderWidth: 1, borderRadius: 14, padding: 12, alignItems: 'center' },
  statValue: { fontSize: 20, fontWeight: '800' },
  statLabel: { fontSize: 12, marginTop: 2 },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 16, paddingBottom: 8 },
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7 },
  exportBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.yellow, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  exportText: { color: colors.black, fontWeight: '700', fontSize: 13 },
  box: { margin: 16, borderWidth: 1, borderRadius: 14, padding: 16 },
  techCard: { marginHorizontal: 16, marginTop: 10, borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  splitRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  split: { flex: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderBottomWidth: 1 },
});

export default function OvertimeScreen() {
  return (
    <RequirePermission permission="approve_callouts" name="Callout Overtime">
      <Overtime />
    </RequirePermission>
  );
}
