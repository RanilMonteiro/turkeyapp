import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, useColorScheme, ActivityIndicator, Modal, Platform, PanResponder
} from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, ChevronDown, MapPin, User, Tag, ChevronLeft, ChevronRight, X, FileDown, FileSpreadsheet } from 'lucide-react-native';
import { Calendar } from 'react-native-calendars';
import { supabase } from '../../../lib/supabase';
import { useFocusEffect } from '@react-navigation/native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { notify } from '../../../lib/notify';
import { downloadHtmlAsPdf } from '../../../lib/htmlToPdf';
import { exportLeaveToExcel, MAX_EXPORT_DAYS, daysBetween } from '../../../lib/leaveExcel';
import DatePickerField from '../../../components/DatepickerField';

const colors = {
  yellow: '#fbbf24',
  white: '#ffffff',
  black: '#000000',
  gray: {
    50: '#f8fafc', 200: '#e2e8f0', 400: '#94a3b8',
    500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a',
  }
};

const STATUS_COLORS: Record<string, string> = {
  approved: '#10b981',
  pending: '#f59e0b',
  in_review: '#3b82f6',
  declined: '#ef4444',
  cancelled: '#94a3b8',
};

type LeaveEntry = {
  submissionId: string;
  employeeId: string;
  employeeName: string;
  branchId: string | null;
  branchName: string | null;
  leaveType: string | null;
  status: string;
  fromDate: string;
  toDate: string;
};

type Branch = { id: string; name: string };
type PersonOption = { id: string; full_name: string };

// One row per leave record, clipped to whichever month is being
// reported on. If someone has both paid and unpaid leave in the same
// month, that's two separate rows here (not merged) — matching how
// the calendar itself treats each submission as its own entry.
type MonthlyReportRow = {
  employeeName: string;
  leaveType: string;
  fromDate: string;
  toDate: string;
  days: number;
  status: string;
};

export default function LeaveCalendar() {
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';

  const [role, setRole] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<LeaveEntry[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [people, setPeople] = useState<PersonOption[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<string[]>([]);

  // Filters
  const [filterBranch, setFilterBranch] = useState<string | null>(null);
  const [filterPerson, setFilterPerson] = useState<string | null>(null);
  const [filterLeaveType, setFilterLeaveType] = useState<string | null>(null);
  const [showBranchDropdown, setShowBranchDropdown] = useState(false);
  const [showPersonDropdown, setShowPersonDropdown] = useState(false);
  const [showTypeDropdown, setShowTypeDropdown] = useState(false);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  // Month shown on the main calendar (month is 0-indexed). Driven by our own
  // header — same as the Operational Calendar — so it is easy to move around.
  const [viewDate, setViewDate] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => new Date().getFullYear());

  // Monthly report modal — separate from the day-click detail view.
  // Lets you page through months and export a flat list to PDF.
  const [monthReportVisible, setMonthReportVisible] = useState(false);
  const [reportMonth, setReportMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() }; // month is 0-indexed
  });
  const [generatingPdf, setGeneratingPdf] = useState(false);

  // Excel export — pick any From / To date
  const [excelVisible, setExcelVisible] = useState(false);
  const [excelFrom, setExcelFrom] = useState(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [excelTo, setExcelTo] = useState(() => {
    const n = new Date();
    const last = new Date(n.getFullYear(), n.getMonth() + 1, 0);
    return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`;
  });
  const [exportingExcel, setExportingExcel] = useState(false);

  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    muted: isDark ? colors.gray[500] : colors.gray[400],
    input: isDark ? colors.gray[800] : colors.gray[50],
  };

  useFocusEffect(
    useCallback(() => {
      fetchAll();
    }, [])
  );

  async function fetchAll() {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData.user?.id ?? null;
    setUserId(uid);

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', uid)
      .single();
    const myRole = profile?.role ?? null;
    setRole(myRole);

    const { data: branchData } = await supabase.from('branches').select('*').order('name');
    if (branchData) setBranches(branchData);

    // Person list scope depends on role
    if (myRole === 'hr' || myRole === 'superuser') {
      const { data: everyone } = await supabase
        .from('profiles')
        .select('id, full_name')
        .neq('role', 'superuser')
        .order('full_name');
      if (everyone) setPeople(everyone);
    } else if (myRole === 'admin') {
      // Admin sees: themselves + everyone in a branch they were granted,
      // with per-person overrides winning (included=false hides, true shows).
      const [{ data: branchGrants }, { data: overrides }, { data: allPeople }] = await Promise.all([
        supabase.from('leave_calendar_branch_grants').select('branch_id').eq('admin_id', uid),
        supabase.from('leave_calendar_person_overrides').select('employee_id, included').eq('admin_id', uid),
        supabase.from('profiles').select('id, full_name, branch_id').neq('role', 'superuser').order('full_name'),
      ]);
      const grantedBranches = new Set((branchGrants ?? []).map((g: any) => g.branch_id));
      const overrideMap = new Map((overrides ?? []).map((o: any) => [o.employee_id, o.included]));
      const grantedPeople = (allPeople ?? []).filter((p: any) => {
        if (p.id === uid) return false;
        const o = overrideMap.get(p.id);
        if (o !== undefined) return o;
        return !!p.branch_id && grantedBranches.has(p.branch_id);
      });
      const me = (allPeople ?? []).find((p: any) => p.id === uid)
        ?? (await supabase.from('profiles').select('id, full_name').eq('id', uid).single()).data;
      const combined = me ? [me, ...grantedPeople] : grantedPeople;
      setPeople(combined);
    }
    // technicians get no person list — they only ever see their own

    await fetchLeaveEntries(uid, myRole);
    setLoading(false);
  }

  async function fetchLeaveEntries(uid: string | null, myRole: string | null) {
    if (!uid || !myRole) return;

    // Leave templates are identified by category = 'leave'
    const { data: leaveTemplates } = await supabase
      .from('form_templates')
      .select('id, name')
      .eq('category', 'leave');

    if (!leaveTemplates || leaveTemplates.length === 0) {
      setEntries([]);
      return;
    }
    const templateIds = leaveTemplates.map(t => t.id);

    let query = supabase
      .from('form_submissions')
      .select('id, employee_id, status, form_data, template_id, employee:employee_id(full_name, branch_id, branches!branch_id(name))')
      .in('template_id', templateIds);

    // Technician: only their own. RLS also enforces this, but scoping
    // the query avoids relying solely on RLS for the UI's own logic.
    if (myRole === 'technician') {
      query = query.eq('employee_id', uid);
    }

    const { data: submissions } = await query;
    if (!submissions) { setEntries([]); return; }

    // Need each template's field ids for "from date" / "to date" / "type of leave"
    const { data: allFields } = await supabase
      .from('form_fields')
      .select('id, label, template_id')
      .in('template_id', templateIds);

    function findFieldId(templateId: string, matches: string[]): string | undefined {
      return allFields?.find(f =>
        f.template_id === templateId &&
        matches.some(m => f.label.toLowerCase().includes(m))
      )?.id;
    }

    const parsed: LeaveEntry[] = submissions.map((s: any) => {
      const fromFieldId = findFieldId(s.template_id, ['leave required from', 'from (date)', 'start date']);
      const toFieldId = findFieldId(s.template_id, ['leave required to', 'to (date)', 'end date']);
      const typeFieldId = findFieldId(s.template_id, ['type of leave']);

      return {
        submissionId: s.id,
        employeeId: s.employee_id,
        employeeName: s.employee?.full_name ?? 'Unknown',
        branchId: s.employee?.branch_id ?? null,
        branchName: s.employee?.branches?.name ?? null,
        leaveType: typeFieldId ? s.form_data[typeFieldId] : null,
        status: s.status,
        fromDate: fromFieldId ? s.form_data[fromFieldId] : null,
        toDate: toFieldId ? s.form_data[toFieldId] : null,
      };
    }).filter(e => e.fromDate && e.toDate);

    setEntries(parsed);

    const types = Array.from(new Set(parsed.map(e => e.leaveType).filter(Boolean))) as string[];
    setLeaveTypes(types);
  }

  const filteredEntries = entries.filter(e => {
    if (filterBranch && e.branchId !== filterBranch) return false;
    if (filterPerson && e.employeeId !== filterPerson) return false;
    if (filterLeaveType && e.leaveType !== filterLeaveType) return false;
    return true;
  });

  // Build marked dates for the calendar — a dot per day a leave spans,
  // colored by status. Multiple leaves on one day get multiple dots.
  function toDateString(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function expandDateRange(from: string, to: string): string[] {
  const dates: string[] = [];
  let current = new Date(from + 'T00:00:00');
  const end = new Date(to + 'T00:00:00');
  while (current <= end) {
    dates.push(toDateString(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

  const markedDates: Record<string, any> = {};
  filteredEntries.forEach(entry => {
    const dates = expandDateRange(entry.fromDate, entry.toDate);
    dates.forEach(date => {
      if (!markedDates[date]) markedDates[date] = { dots: [] };
      markedDates[date].dots.push({ color: STATUS_COLORS[entry.status] ?? colors.gray[400] });
    });
  });

  if (selectedDate) {
    markedDates[selectedDate] = {
      ...(markedDates[selectedDate] ?? {}),
      selected: true,
      selectedColor: `${colors.yellow}40`,
    };
  }

  const entriesForSelectedDate = selectedDate
    ? filteredEntries.filter(e => expandDateRange(e.fromDate, e.toDate).includes(selectedDate))
    : [];

  const showBranchFilter = role === 'hr' || role === 'superuser' || role === 'admin';
  const showPersonFilter = role === 'hr' || role === 'superuser' || role === 'admin';
  const showTypeFilter = role !== null; // everyone can filter by type, including technicians (their own leaves)

  // Monthly report (with PDF download) is restricted to HR and superuser.
  // Admins and technicians never see the button or the modal, regardless
  // of what filters are otherwise open to them.
  const canViewMonthlyReport = role === 'hr' || role === 'superuser';

  // ---------- Monthly report ----------

  function getMonthBounds(year: number, month: number): { start: Date; end: Date } {
    const start = new Date(year, month, 1);
    const end = new Date(year, month + 1, 0); // last day of the month
    return { start, end };
  }

  function daysBetweenInclusive(a: Date, b: Date): number {
    const ms = b.getTime() - a.getTime();
    return Math.round(ms / (1000 * 60 * 60 * 24)) + 1;
  }

  // Flat, one-row-per-leave-record list clipped to the chosen month.
  // Sorted by name then start date, so paid/unpaid leave for the same
  // person sit next to each other as separate rows rather than merging.
  function buildMonthlyReport(year: number, month: number): MonthlyReportRow[] {
    const { start, end } = getMonthBounds(year, month);
    const rows: MonthlyReportRow[] = [];

    filteredEntries.forEach(entry => {
      const entryFrom = new Date(entry.fromDate + 'T00:00:00');
      const entryTo = new Date(entry.toDate + 'T00:00:00');

      if (entryTo < start || entryFrom > end) return; // no overlap with this month

      const clippedFrom = entryFrom < start ? start : entryFrom;
      const clippedTo = entryTo > end ? end : entryTo;

      rows.push({
        employeeName: entry.employeeName,
        leaveType: entry.leaveType ?? 'Leave',
        fromDate: toDateString(clippedFrom),
        toDate: toDateString(clippedTo),
        days: daysBetweenInclusive(clippedFrom, clippedTo),
        status: entry.status,
      });
    });

    rows.sort((a, b) => {
      const nameCompare = a.employeeName.localeCompare(b.employeeName);
      return nameCompare !== 0 ? nameCompare : a.fromDate.localeCompare(b.fromDate);
    });

    return rows;
  }

  function goToPreviousMonth() {
    setReportMonth(prev => (prev.month === 0 ? { year: prev.year - 1, month: 11 } : { year: prev.year, month: prev.month - 1 }));
  }

  function goToNextMonth() {
    setReportMonth(prev => (prev.month === 11 ? { year: prev.year + 1, month: 0 } : { year: prev.year, month: prev.month + 1 }));
  }

  function escapeHtml(str: string): string {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  async function handleExportPdf(rows: MonthlyReportRow[], year: number, month: number) {
    setGeneratingPdf(true);
    try {
      const monthLabel = new Date(year, month, 1).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });

      const tableRows = rows.map(r => `
        <tr>
          <td>${escapeHtml(r.employeeName)}</td>
          <td>${escapeHtml(r.leaveType)}</td>
          <td>${r.fromDate} - ${r.toDate}</td>
          <td style="text-align:center;">${r.days}</td>
          <td style="text-transform:capitalize;">${escapeHtml(r.status.replace('_', ' '))}</td>
        </tr>`).join('');

      const html = `
        <html><head><meta charset="utf-8" />
          <style>
            body { font-family: -apple-system, Helvetica, Arial, sans-serif; padding: 24px; color: #1e293b; }
            h1 { font-size: 20px; margin-bottom: 4px; }
            p.sub { color: #64748b; margin-top: 0; margin-bottom: 20px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 10px; font-size: 13px; text-align: left; }
            th { background: #f8fafc; font-weight: 700; }
          </style>
        </head><body>
          <h1>Leave Report — ${monthLabel}</h1>
          <p class="sub">${rows.length} leave record${rows.length === 1 ? '' : 's'}</p>
          <table>
            <thead><tr><th>Employee</th><th>Leave Type</th><th>Dates</th><th>Days</th><th>Status</th></tr></thead>
            <tbody>${tableRows || '<tr><td colspan="5" style="text-align:center;color:#94a3b8;">No leave recorded this month.</td></tr>'}</tbody>
          </table>
        </body></html>`;

      if (Platform.OS === 'web') {
        // On web, build a real PDF and download it directly (no print dialog).
        await downloadHtmlAsPdf(html, `Leave_Report_${year}-${String(month + 1).padStart(2, '0')}.pdf`, {
          title: `Leave Report - ${monthLabel}`,
          subtitle: `${rows.length} leave record${rows.length === 1 ? '' : 's'}`,
          logoUrl: Asset.fromModule(require('../../../assets/images/turnkey-logo.png')).uri,
        });
        setGeneratingPdf(false);
        return;
      }

      const result = await Print.printToFileAsync({ html });
      if (!result?.uri) {
        notify('Error', 'Could not generate the PDF file.');
        setGeneratingPdf(false);
        return;
      }
      const { uri } = result;

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Leave Report - ${monthLabel}` });
      } else {
        notify('PDF ready', `Saved to ${uri}`);
      }
    } catch (e: any) {
      notify('Error', e.message ?? 'Could not generate PDF.');
    }
    setGeneratingPdf(false);
  }

  // Export ALL employees (HR / superuser only). Only approved leave is shown.
  async function handleExportExcel() {
    if (!excelFrom || !excelTo) { notify('Dates needed', 'Choose a From and To date.'); return; }
    if (excelTo < excelFrom) { notify('Check dates', '"To" must be on or after "From".'); return; }
    if (daysBetween(excelFrom, excelTo).length > MAX_EXPORT_DAYS) {
      notify('Range too long', `Please choose ${MAX_EXPORT_DAYS} days or less.`);
      return;
    }
    setExportingExcel(true);
    try {
      const { data: profs, error } = await supabase
        .from('profiles')
        .select('id, full_name, employee_number')
        .neq('role', 'superuser')
        .eq('is_archived', false);
      if (error) throw error;

      await exportLeaveToExcel({
        employees: (profs ?? []).map((p: any) => ({
          id: p.id,
          fullName: p.full_name ?? 'Unknown',
          number: p.employee_number ?? null,
        })),
        leaves: entries
          .filter(e => e.status === 'approved')
          .map(e => ({ employeeId: e.employeeId, leaveType: e.leaveType, fromDate: e.fromDate, toDate: e.toDate })),
        from: excelFrom,
        to: excelTo,
      });
      setExcelVisible(false);
    } catch (e: any) {
      notify('Error', e?.message ?? 'Could not export to Excel.');
    }
    setExportingExcel(false);
  }

  function stepViewMonth(dir: 1 | -1) {
    setViewDate(prev => {
      const d = new Date(prev.year, prev.month + dir, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  }

  function goToToday() {
    const now = new Date();
    setViewDate({ year: now.getFullYear(), month: now.getMonth() });
    setSelectedDate(toDateString(now));
  }

  // Swipe left/right on the calendar to change month.
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) =>
          Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_e, g) => {
          if (g.dx <= -50) stepViewMonth(1);
          else if (g.dx >= 50) stepViewMonth(-1);
        },
      }),
    []
  );

  const monthlyReportRows = buildMonthlyReport(reportMonth.year, reportMonth.month);

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={colors.yellow} size="large" />
      </View>
    );
  }

  return (
    <>
      <ScrollView style={[styles.container, { backgroundColor: theme.background }]} contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}>
            <ArrowLeft color={colors.yellow} size={24} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: theme.text }]}>Leave Calendar</Text>
          <View style={{ width: 24 }} />
        </View>

        {/* Filters */}
        <View style={styles.filterRow}>
          {showPersonFilter && (
            <TouchableOpacity
              style={[styles.filterChip, { backgroundColor: theme.card, borderColor: filterPerson ? colors.yellow : theme.border }]}
              onPress={() => setShowPersonDropdown(true)}
            >
              <User color={filterPerson ? colors.yellow : theme.subtext} size={14} />
              <Text style={[styles.filterChipText, { color: filterPerson ? colors.yellow : theme.subtext }]}>
                {filterPerson ? people.find(p => p.id === filterPerson)?.full_name ?? 'Person' : 'Everyone'}
              </Text>
            </TouchableOpacity>
          )}
          {showBranchFilter && (
            <TouchableOpacity
              style={[styles.filterChip, { backgroundColor: theme.card, borderColor: filterBranch ? colors.yellow : theme.border }]}
              onPress={() => setShowBranchDropdown(true)}
            >
              <MapPin color={filterBranch ? colors.yellow : theme.subtext} size={14} />
              <Text style={[styles.filterChipText, { color: filterBranch ? colors.yellow : theme.subtext }]}>
                {filterBranch ? branches.find(b => b.id === filterBranch)?.name ?? 'Branch' : 'All Branches'}
              </Text>
            </TouchableOpacity>
          )}
          {showTypeFilter && leaveTypes.length > 0 && (
            <TouchableOpacity
              style={[styles.filterChip, { backgroundColor: theme.card, borderColor: filterLeaveType ? colors.yellow : theme.border }]}
              onPress={() => setShowTypeDropdown(true)}
            >
              <Tag color={filterLeaveType ? colors.yellow : theme.subtext} size={14} />
              <Text style={[styles.filterChipText, { color: filterLeaveType ? colors.yellow : theme.subtext }]}>
                {filterLeaveType ?? 'All Types'}
              </Text>
            </TouchableOpacity>
          )}
          {(filterBranch || filterPerson || filterLeaveType) && (
            <TouchableOpacity
              style={styles.clearFiltersBtn}
              onPress={() => { setFilterBranch(null); setFilterPerson(null); setFilterLeaveType(null); }}
            >
              <Text style={{ color: '#ef4444', fontSize: 12, fontWeight: '600' }}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Monthly report entry point — HR and superuser only */}
        {canViewMonthlyReport && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginHorizontal: 16, marginBottom: 12 }}>
            <TouchableOpacity
              style={[styles.reportOpenBtn, { backgroundColor: theme.card, borderColor: theme.border, marginHorizontal: 0, marginBottom: 0 }]}
              onPress={() => setMonthReportVisible(true)}
            >
              <FileDown color={colors.yellow} size={16} />
              <Text style={{ color: colors.yellow, fontWeight: '700', fontSize: 13 }}>Monthly Report</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.reportOpenBtn, { backgroundColor: theme.card, borderColor: theme.border, marginHorizontal: 0, marginBottom: 0 }]}
              onPress={() => setExcelVisible(true)}
            >
              <FileSpreadsheet color={colors.yellow} size={16} />
              <Text style={{ color: colors.yellow, fontWeight: '700', fontSize: 13 }}>Export to Excel</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Legend */}
        <View style={styles.legendRow}>
          {Object.entries(STATUS_COLORS).map(([status, color]) => (
            <View key={status} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: color }]} />
              <Text style={[styles.legendText, { color: theme.subtext }]}>{status.replace('_', ' ')}</Text>
            </View>
          ))}
        </View>

        {/* Calendar */}
        <View style={[styles.calendarCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {/* Month nav — tap the month to jump to any month / year */}
          <View style={styles.monthNavRow}>
            <TouchableOpacity onPress={() => stepViewMonth(-1)} style={styles.monthNavBtn}>
              <ChevronLeft color={colors.yellow} size={22} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => { setPickerYear(viewDate.year); setShowMonthPicker(true); }}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: 160 }}
            >
              <Text style={[styles.monthNavLabel, { color: theme.text, minWidth: 0 }]}>
                {new Date(viewDate.year, viewDate.month, 1).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}
              </Text>
              <ChevronDown color={theme.muted} size={16} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => stepViewMonth(1)} style={styles.monthNavBtn}>
              <ChevronRight color={colors.yellow} size={22} />
            </TouchableOpacity>
          </View>

          <View style={styles.todayRow}>
            <TouchableOpacity
              onPress={goToToday}
              style={[styles.todayPill, { borderColor: theme.border, backgroundColor: theme.input }]}
            >
              <Text style={{ color: theme.text, fontSize: 12.5, fontWeight: '700' }}>Today</Text>
            </TouchableOpacity>
          </View>

          <View {...swipe.panHandlers}>
            <Calendar
              key={`${viewDate.year}-${viewDate.month}`}
              current={`${viewDate.year}-${String(viewDate.month + 1).padStart(2, '0')}-01`}
              hideArrows
              renderHeader={() => <View />}
              firstDay={1}
              markingType="multi-dot"
              markedDates={markedDates}
              onDayPress={(day) => setSelectedDate(day.dateString)}
              theme={{
                backgroundColor: theme.card,
                calendarBackground: theme.card,
                textSectionTitleColor: theme.subtext,
                dayTextColor: theme.text,
                textDisabledColor: theme.muted,
                todayTextColor: colors.yellow,
                selectedDayTextColor: theme.text,
                textDayFontSize: 14,
                textDayHeaderFontSize: 12,
                textDayFontWeight: '400',
                textDayHeaderFontWeight: '500',
              }}
            />
          </View>
        </View>

        {/* Selected day details */}
        {selectedDate && (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              {new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            </Text>
            {entriesForSelectedDate.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.muted }]}>No leave on this day.</Text>
            ) : (
              entriesForSelectedDate.map(entry => (
                <TouchableOpacity
                  key={entry.submissionId}
                  style={[styles.entryRow, { borderColor: theme.border }]}
                  onPress={() => router.push(`/(app)/hr/requests/${entry.submissionId}` as any)}
                >
                  <View style={[styles.statusDot, { backgroundColor: STATUS_COLORS[entry.status] ?? colors.gray[400] }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.entryName, { color: theme.text }]}>{entry.employeeName}</Text>
                    <Text style={[styles.entryMeta, { color: theme.subtext }]}>
                      {entry.leaveType ?? 'Leave'} {entry.branchName ? `· ${entry.branchName}` : ''}
                    </Text>
                    <Text style={[styles.entryDates, { color: theme.muted }]}>
                      {entry.fromDate} → {entry.toDate}
                    </Text>
                  </View>
                  <Text style={[styles.entryStatus, { color: STATUS_COLORS[entry.status] }]}>
                    {entry.status.replace('_', ' ')}
                  </Text>
                </TouchableOpacity>
              ))
            )}
          </View>
        )}
      </ScrollView>

      {/* Jump to any month / year */}
      <Modal visible={showMonthPicker} transparent animationType="fade" onRequestClose={() => setShowMonthPicker(false)}>
        <TouchableOpacity style={styles.pickerOverlay} activeOpacity={1} onPress={() => setShowMonthPicker(false)}>
          <View style={[styles.pickerSheet, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <TouchableOpacity onPress={() => setPickerYear(y => y - 1)} style={styles.monthNavBtn}>
                <ChevronLeft color={colors.yellow} size={22} />
              </TouchableOpacity>
              <Text style={[styles.pickerTitle, { color: theme.text, marginBottom: 0 }]}>{pickerYear}</Text>
              <TouchableOpacity onPress={() => setPickerYear(y => y + 1)} style={styles.monthNavBtn}>
                <ChevronRight color={colors.yellow} size={22} />
              </TouchableOpacity>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Array.from({ length: 12 }, (_, m) => {
                const isCurrent = viewDate.year === pickerYear && viewDate.month === m;
                return (
                  <TouchableOpacity
                    key={m}
                    style={{
                      width: '31%', paddingVertical: 14, borderRadius: 10, borderWidth: 1, alignItems: 'center',
                      borderColor: isCurrent ? colors.yellow : theme.border,
                      backgroundColor: isCurrent ? `${colors.yellow}20` : theme.input,
                    }}
                    onPress={() => {
                      setViewDate({ year: pickerYear, month: m });
                      setShowMonthPicker(false);
                    }}
                  >
                    <Text style={{ color: isCurrent ? colors.yellow : theme.text, fontWeight: '700', fontSize: 14 }}>
                      {new Date(pickerYear, m, 1).toLocaleDateString('en-ZA', { month: 'short' })}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Person picker */}
      <Modal visible={showPersonDropdown} transparent animationType="fade" onRequestClose={() => setShowPersonDropdown(false)}>
        <TouchableOpacity style={styles.pickerOverlay} activeOpacity={1} onPress={() => setShowPersonDropdown(false)}>
          <View style={[styles.pickerSheet, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.pickerTitle, { color: theme.text }]}>Filter by Person</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              <TouchableOpacity style={[styles.dropdownItem, { borderBottomColor: theme.border }]} onPress={() => { setFilterPerson(null); setShowPersonDropdown(false); }}>
                <Text style={[styles.dropdownItemText, { color: theme.text }]}>Everyone</Text>
              </TouchableOpacity>
              {people.map(p => (
                <TouchableOpacity
                  key={p.id}
                  style={[styles.dropdownItem, { borderBottomColor: theme.border }, filterPerson === p.id && { backgroundColor: `${colors.yellow}20` }]}
                  onPress={() => { setFilterPerson(p.id); setShowPersonDropdown(false); }}
                >
                  <Text style={[styles.dropdownItemText, { color: filterPerson === p.id ? colors.yellow : theme.text }]}>{p.full_name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Branch picker */}
      <Modal visible={showBranchDropdown} transparent animationType="fade" onRequestClose={() => setShowBranchDropdown(false)}>
        <TouchableOpacity style={styles.pickerOverlay} activeOpacity={1} onPress={() => setShowBranchDropdown(false)}>
          <View style={[styles.pickerSheet, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.pickerTitle, { color: theme.text }]}>Filter by Branch</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              <TouchableOpacity style={[styles.dropdownItem, { borderBottomColor: theme.border }]} onPress={() => { setFilterBranch(null); setShowBranchDropdown(false); }}>
                <Text style={[styles.dropdownItemText, { color: theme.text }]}>All Branches</Text>
              </TouchableOpacity>
              {branches.map(s => (
                <TouchableOpacity
                  key={s.id}
                  style={[styles.dropdownItem, { borderBottomColor: theme.border }, filterBranch === s.id && { backgroundColor: `${colors.yellow}20` }]}
                  onPress={() => { setFilterBranch(s.id); setShowBranchDropdown(false); }}
                >
                  <Text style={[styles.dropdownItemText, { color: filterBranch === s.id ? colors.yellow : theme.text }]}>{s.name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Leave type picker */}
      <Modal visible={showTypeDropdown} transparent animationType="fade" onRequestClose={() => setShowTypeDropdown(false)}>
        <TouchableOpacity style={styles.pickerOverlay} activeOpacity={1} onPress={() => setShowTypeDropdown(false)}>
          <View style={[styles.pickerSheet, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.pickerTitle, { color: theme.text }]}>Filter by Leave Type</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              <TouchableOpacity style={[styles.dropdownItem, { borderBottomColor: theme.border }]} onPress={() => { setFilterLeaveType(null); setShowTypeDropdown(false); }}>
                <Text style={[styles.dropdownItemText, { color: theme.text }]}>All Types</Text>
              </TouchableOpacity>
              {leaveTypes.map(t => (
                <TouchableOpacity
                  key={t}
                  style={[styles.dropdownItem, { borderBottomColor: theme.border }, filterLeaveType === t && { backgroundColor: `${colors.yellow}20` }]}
                  onPress={() => { setFilterLeaveType(t); setShowTypeDropdown(false); }}
                >
                  <Text style={[styles.dropdownItemText, { color: filterLeaveType === t ? colors.yellow : theme.text }]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Excel export — choose From / To */}
      <Modal visible={excelVisible && canViewMonthlyReport} transparent animationType="fade" onRequestClose={() => setExcelVisible(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: theme.card, borderRadius: 16, borderWidth: 1, borderColor: theme.border, padding: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>Export Leave to Excel</Text>
              <TouchableOpacity onPress={() => setExcelVisible(false)}><X color={theme.muted} size={22} /></TouchableOpacity>
            </View>
            <Text style={{ color: theme.subtext, fontSize: 12.5, lineHeight: 18, marginBottom: 14 }}>
              All employees, one column per day, with the type of approved leave they took. Weekends are shaded grey.
            </Text>

            <Text style={{ color: theme.subtext, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>FROM</Text>
            <DatePickerField value={excelFrom} onChange={setExcelFrom} isDark={isDark} theme={theme} style={{ marginBottom: 14 }} />
            <Text style={{ color: theme.subtext, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>TO</Text>
            <DatePickerField value={excelTo} onChange={setExcelTo} isDark={isDark} theme={theme} style={{ marginBottom: 18 }} />

            <TouchableOpacity
              style={[styles.saveBtn, { margin: 0 }, exportingExcel && { opacity: 0.6 }]}
              onPress={handleExportExcel}
              disabled={exportingExcel}
            >
              {exportingExcel ? <ActivityIndicator color={colors.black} /> : <Text style={styles.saveBtnText}>Download Excel</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Monthly Report modal — month picker + flat list + PDF export.
          Gated a second time here (not just the button) so it can't be
          shown even if monthReportVisible somehow got set to true. */}
      <Modal visible={monthReportVisible && canViewMonthlyReport} animationType="slide" transparent={false} onRequestClose={() => setMonthReportVisible(false)}>
        <View style={[styles.modalContainer, { backgroundColor: theme.background }]}>
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <TouchableOpacity onPress={() => setMonthReportVisible(false)}>
              <X color={theme.muted} size={24} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Monthly Leave Report</Text>
            <View style={{ width: 24 }} />
          </View>

          <View style={styles.monthNavRow}>
            <TouchableOpacity onPress={goToPreviousMonth} style={styles.monthNavBtn}>
              <ChevronLeft color={colors.yellow} size={22} />
            </TouchableOpacity>
            <Text style={[styles.monthNavLabel, { color: theme.text }]}>
              {new Date(reportMonth.year, reportMonth.month, 1).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}
            </Text>
            <TouchableOpacity onPress={goToNextMonth} style={styles.monthNavBtn}>
              <ChevronRight color={colors.yellow} size={22} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 100 }}>
            {monthlyReportRows.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.muted, textAlign: 'center', marginTop: 24 }]}>
                No leave recorded for this month.
              </Text>
            ) : (
              monthlyReportRows.map((row, i) => (
                <View key={i} style={[styles.reportRow, { borderColor: theme.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.reportName, { color: theme.text }]}>{row.employeeName}</Text>
                    <Text style={[styles.reportMeta, { color: theme.subtext }]}>
                      {row.leaveType} · {row.fromDate} → {row.toDate}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[styles.reportDays, { color: colors.yellow }]}>{row.days}d</Text>
                    <Text style={{ fontSize: 11, fontWeight: '600', color: STATUS_COLORS[row.status] ?? colors.gray[400], textTransform: 'capitalize' }}>
                      {row.status.replace('_', ' ')}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </ScrollView>

          <TouchableOpacity
            style={[styles.saveBtn, (generatingPdf || monthlyReportRows.length === 0) && { opacity: 0.6 }, styles.stickyBottomBtn]}
            onPress={() => handleExportPdf(monthlyReportRows, reportMonth.year, reportMonth.month)}
            disabled={generatingPdf || monthlyReportRows.length === 0}
          >
            {generatingPdf ? <ActivityIndicator color={colors.black} /> : <Text style={styles.saveBtnText}>Export as PDF</Text>}
          </TouchableOpacity>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  content: { paddingBottom: 48 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 60, paddingBottom: 16,
  },
  headerTitle: { fontSize: 18, fontWeight: '700', flex: 1, textAlign: 'center' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginBottom: 10 },
  filterChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
  },
  filterChipText: { fontSize: 13, fontWeight: '600' },
  clearFiltersBtn: { justifyContent: 'center', paddingHorizontal: 8 },
  reportOpenBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7,
    marginHorizontal: 16, marginBottom: 12,
  },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16, marginBottom: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 11, textTransform: 'capitalize' },
  calendarCard: { marginHorizontal: 16, borderRadius: 16, borderWidth: 1, overflow: 'hidden', marginBottom: 16 },
  card: { marginHorizontal: 16, borderRadius: 16, borderWidth: 1, padding: 16 },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: 12 },
  emptyText: { fontSize: 13, fontStyle: 'italic' },
  entryRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  entryName: { fontSize: 14, fontWeight: '600' },
  entryMeta: { fontSize: 12, marginTop: 2 },
  entryDates: { fontSize: 11, marginTop: 2 },
  entryStatus: { fontSize: 11, fontWeight: '700', textTransform: 'capitalize' },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  pickerSheet: { width: '100%', maxWidth: 420, borderRadius: 16, borderWidth: 1, padding: 16 },
  pickerTitle: { fontSize: 16, fontWeight: '700', marginBottom: 12 },
  dropdownItem: { padding: 14, borderBottomWidth: 1 },
  dropdownItemText: { fontSize: 15 },
  // Monthly report modal
  modalContainer: { flex: 1 },
  modalHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 60, paddingBottom: 16, borderBottomWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  monthNavRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, paddingVertical: 14 },
  todayRow: { flexDirection: 'row', justifyContent: 'center', paddingBottom: 6 },
  todayPill: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6 },
  monthNavBtn: { padding: 8 },
  monthNavLabel: { fontSize: 16, fontWeight: '700', minWidth: 160, textAlign: 'center' },
  reportRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 12, borderBottomWidth: 1,
  },
  reportName: { fontSize: 14, fontWeight: '600' },
  reportMeta: { fontSize: 12, marginTop: 2 },
  reportDays: { fontSize: 14, fontWeight: '700' },
  saveBtn: {
    backgroundColor: colors.yellow, borderRadius: 14, height: 56,
    alignItems: 'center', justifyContent: 'center', margin: 16,
  },
  saveBtnText: { color: colors.black, fontSize: 16, fontWeight: '700' },
  stickyBottomBtn: { position: 'absolute', bottom: 0, left: 0, right: 0 },
});