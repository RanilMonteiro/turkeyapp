import { useState, useCallback, useMemo } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, TextInput,
  useColorScheme, ActivityIndicator, Modal, Platform, Linking, RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft, Plus, X, Search, ChevronDown, ChevronUp, Upload, Trash2, GraduationCap,
  Pencil, Check, ListChecks, Users, Settings, MapPin, AlertTriangle, Clock, CheckCircle,
} from 'lucide-react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from '../../../lib/supabase';
import { notify, confirm } from '../../../lib/notify';
import { useAccess } from '../../../context/AccessContext';
import DatePickerField from '../../../components/DatepickerField';

const colors = {
  yellow: '#fbbf24', white: '#ffffff', black: '#000000',
  gray: { 50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};

// Status colours
const OK = '#10b981';
const SOON = '#f59e0b';
const BAD = '#ef4444';

type Site = { id: string; name: string };
type Emp = { id: string; full_name: string | null };
type TType = { id: string; name: string; expiry_days: number | null; sort_order: number; training_site_id: string | null };
type Col = { id: string; name: string; expiry_days: number | null; ids: string[] };
type TDoc = {
  id: string; name: string; description: string | null; file_url: string;
  document_date: string | null; expiry_date: string | null;
  employee_id: string | null; training_type_id: string | null;
};
type Rec = { mode: 'add' | 'edit'; doc?: TDoc; employeeId: string; colId: string; locked: boolean };
type Kind = 'valid' | 'soon' | 'expired' | 'none';

const pad = (n: number) => String(n).padStart(2, '0');
const toStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => toStr(new Date());
const midnight = (s: string) => new Date(s + 'T00:00:00');
const fmt = (s: string | null) => (s ? s.replace(/-/g, '/') : '');

function addDays(dateStr: string, days: number): string {
  const d = midnight(dateStr);
  d.setDate(d.getDate() + days);
  return toStr(d);
}
function daysBetween(from: string, to: Date): number {
  const t = new Date(to); t.setHours(0, 0, 0, 0);
  return Math.round((t.getTime() - midnight(from).getTime()) / 86400000);
}
function daysLeft(expiry: string | null): number | null {
  if (!expiry) return null;
  return -daysBetween(expiry, new Date());
}

async function fileToUint8Array(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    return new Uint8Array(await blob.arrayBuffer());
  }
  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}


// Plain-English status for one training (valid / expiring in 30 days / expired / not done)
function statusOf(d: TDoc | undefined, col: Col): { kind: Kind; text: string } {
  if (!d || !d.document_date) return { kind: 'none', text: 'Not done yet' };
  const expiry = d.expiry_date ?? (col.expiry_days ? addDays(d.document_date, col.expiry_days) : null);
  const left = daysLeft(expiry);
  if (left === null) return { kind: 'valid', text: 'Valid · no expiry' };
  if (left < 0) { const n = -left; return { kind: 'expired', text: `Expired ${n} day${n === 1 ? '' : 's'} ago` }; }
  if (left === 0) return { kind: 'soon', text: 'Expires today' };
  if (left <= 30) return { kind: 'soon', text: `Expires in ${left} day${left === 1 ? '' : 's'}` };
  return { kind: 'valid', text: `Valid · ${left} days left` };
}


// ── Small shared UI bits ──────────────────────────────────────────────
function Dd({ label, value, placeholder, disabled, open, onToggle, theme, children }: any) {
  return (
    <View style={{ marginBottom: 18 }}>
      <Text style={[styles.label, { color: theme.subtext }]}>{label}</Text>
      <TouchableOpacity
        disabled={disabled}
        style={[styles.ddBtn, { backgroundColor: theme.input, borderColor: theme.border, opacity: disabled ? 0.5 : 1 }]}
        onPress={onToggle}
      >
        <Text style={{ color: value ? theme.text : theme.subtext, fontSize: 15, flex: 1 }} numberOfLines={1}>{value || placeholder}</Text>
        <ChevronDown color={theme.muted} size={16} />
      </TouchableOpacity>
      {open && (
        <View style={[styles.ddList, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled>{children}</ScrollView>
        </View>
      )}
    </View>
  );
}

function Opt({ text, sub, on, onPress, theme }: any) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.ddItem, { borderBottomColor: theme.border }, on && { backgroundColor: `${colors.yellow}20` }]}
    >
      <Text style={{ color: on ? colors.yellow : theme.text, fontSize: 14, flex: 1 }}>{text}</Text>
      {!!sub && <Text style={{ color: theme.muted, fontSize: 12 }}>{sub}</Text>}
    </TouchableOpacity>
  );
}

function ModalShell({ title, onClose, theme, insetsTop, children }: any) {
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <View style={[styles.header, { paddingTop: insetsTop + 12, backgroundColor: theme.card, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={onClose} style={{ width: 40 }}><X color={theme.muted} size={24} /></TouchableOpacity>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>{title}</Text>
          <View style={{ width: 40 }} />
        </View>
        {children}
      </View>
    </Modal>
  );
}

function Pill({ color, text }: { color: string; text: string }) {
  return (
    <View style={{ backgroundColor: `${color}22`, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3 }}>
      <Text style={{ color, fontSize: 12, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

function ActionBtn({ icon: Icon, label, onPress, color, theme }: any) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.actBtn, { borderColor: color ?? theme.border, backgroundColor: theme.input }]}
    >
      <Icon color={color ?? theme.text} size={15} />
      <Text style={{ color: color ?? theme.text, fontSize: 13, fontWeight: '700' }}>{label}</Text>
    </TouchableOpacity>
  );
}

// ── Manage menu: says in words what each option does ──────────────────
function ManageSheet({ siteName, theme, onClose, onTrainings, onSites }: any) {
  const Item = ({ icon: Icon, title, desc, onPress, disabled }: any) => (
    <TouchableOpacity
      disabled={disabled} onPress={onPress} activeOpacity={0.7}
      style={[styles.manageItem, { borderColor: theme.border, backgroundColor: theme.input, opacity: disabled ? 0.45 : 1 }]}
    >
      <View style={styles.manageIcon}><Icon color={colors.black} size={20} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>{title}</Text>
        <Text style={{ color: theme.subtext, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{desc}</Text>
      </View>
    </TouchableOpacity>
  );
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity activeOpacity={1} onPress={onClose} style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.card, borderColor: theme.border, padding: 16, gap: 10 }]} onStartShouldSetResponder={() => true}>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800', marginBottom: 2 }}>Manage Training</Text>
          <Item
            icon={ListChecks}
            title={siteName ? `Trainings for ${siteName}` : 'Trainings'}
            desc="Choose which trainings are tracked for this site and how long each one is valid."
            disabled={!siteName}
            onPress={onTrainings}
          />
          <Item
            icon={MapPin}
            title="Sites and people"
            desc="Add, rename or delete sites, and choose who works on each one."
            onPress={onSites}
          />
          <TouchableOpacity onPress={onClose} style={{ alignItems: 'center', paddingVertical: 10 }}>
            <Text style={{ color: theme.subtext, fontWeight: '700' }}>Close</Text>
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    </Modal>
  );
}

// ── Manage training sites (add / rename / delete / choose people) ─────
function SitesModal({ sites, counts, theme, insetsTop, onClose, onChanged, onAssign }: any) {
  const [newName, setNewName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [busy, setBusy] = useState(false);

  async function add() {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    const { error } = await supabase.from('training_sites').insert({ name });
    setBusy(false);
    if (error) return notify('Error', error.message);
    setNewName(''); onChanged();
  }
  async function saveEdit() {
    const name = editName.trim();
    if (!editId || !name) return;
    setBusy(true);
    const { error } = await supabase.from('training_sites').update({ name }).eq('id', editId);
    setBusy(false);
    if (error) return notify('Error', error.message);
    setEditId(null); onChanged();
  }
  function remove(s: Site) {
    const n = counts[s.id] ?? 0;
    confirm('Delete site', `Delete "${s.name}" and its trainings?${n ? ` ${n} employee${n === 1 ? ' is' : 's are'} on it.` : ''} Saved training records for it may block this.`, async () => {
      const { error } = await supabase.from('training_sites').delete().eq('id', s.id);
      if (error) notify('Error', error.message); else onChanged();
    });
  }

  return (
    <ModalShell title="Sites and people" onClose={onClose} theme={theme} insetsTop={insetsTop}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 19 }}>
          A site groups employees together and has its own list of trainings. These are separate from the sites on your Sites screen.
        </Text>

        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.label, { color: theme.subtext }]}>ADD A SITE</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              style={[styles.textInput, { flex: 1, backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
              placeholder="Site name" placeholderTextColor={theme.subtext}
              value={newName} onChangeText={setNewName} onSubmitEditing={add}
            />
            <TouchableOpacity style={[styles.addSiteBtn, busy && { opacity: 0.6 }]} onPress={add} disabled={busy}>
              <Plus color={colors.black} size={18} />
              <Text style={{ color: colors.black, fontWeight: '800' }}>Add</Text>
            </TouchableOpacity>
          </View>
        </View>

        {sites.length === 0 && <Text style={{ color: theme.muted, textAlign: 'center', marginTop: 12 }}>No sites yet.</Text>}
        {sites.map((s: Site) => {
          const n = counts[s.id] ?? 0;
          return (
            <View key={s.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 12 }]}>
              {editId === s.id ? (
                <>
                  <TextInput
                    autoFocus
                    style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                    value={editName} onChangeText={setEditName} onSubmitEditing={saveEdit}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <ActionBtn icon={Check} label="Save" color={OK} theme={theme} onPress={saveEdit} />
                    <ActionBtn icon={X} label="Cancel" theme={theme} onPress={() => setEditId(null)} />
                  </View>
                </>
              ) : (
                <>
                  <View>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{s.name}</Text>
                    <Text style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}>{n} employee{n === 1 ? '' : 's'}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <ActionBtn icon={Users} label="Choose people" color="#3b82f6" theme={theme} onPress={() => onAssign(s)} />
                    <ActionBtn icon={Pencil} label="Rename" theme={theme} onPress={() => { setEditId(s.id); setEditName(s.name); }} />
                    <ActionBtn icon={Trash2} label="Delete" color={BAD} theme={theme} onPress={() => remove(s)} />
                  </View>
                </>
              )}
            </View>
          );
        })}
      </ScrollView>
    </ModalShell>
  );
}

// ── Choose which employees are on one site ───────────────────────────
function SiteEmployeesModal({ site, emps, memberIds, theme, insetsTop, onClose, onChanged }: any) {
  const [members, setMembers] = useState<Set<string>>(new Set(memberIds));
  const [q, setQ] = useState('');
  const shown: Emp[] = emps.filter((e: Emp) => (e.full_name ?? '').toLowerCase().includes(q.trim().toLowerCase()));

  async function toggle(id: string) {
    const on = members.has(id);
    setMembers(m => { const n = new Set(m); on ? n.delete(id) : n.add(id); return n; });
    const { error } = on
      ? await supabase.from('training_employee_sites').delete().eq('employee_id', id).eq('site_id', site.id)
      : await supabase.from('training_employee_sites').insert({ employee_id: id, site_id: site.id });
    if (error) notify('Error', error.message); else onChanged();
  }
  async function selectShown() {
    const add = shown.filter(e => !members.has(e.id));
    if (!add.length) return;
    setMembers(m => new Set([...m, ...add.map(e => e.id)]));
    const { error } = await supabase.from('training_employee_sites').insert(add.map(e => ({ employee_id: e.id, site_id: site.id })));
    if (error) notify('Error', error.message); else onChanged();
  }
  async function clearShown() {
    const rm = shown.filter(e => members.has(e.id)).map(e => e.id);
    if (!rm.length) return;
    setMembers(m => { const n = new Set(m); rm.forEach(id => n.delete(id)); return n; });
    const { error } = await supabase.from('training_employee_sites').delete().eq('site_id', site.id).in('employee_id', rm);
    if (error) notify('Error', error.message); else onChanged();
  }

  return (
    <ModalShell title={`${site.name} · Employees`} onClose={onClose} theme={theme} insetsTop={insetsTop}>
      <View style={{ padding: 16, paddingBottom: 8, gap: 10 }}>
        <View style={[styles.search, { backgroundColor: theme.input, borderColor: theme.border }]}>
          <Search color={theme.muted} size={16} />
          <TextInput style={{ flex: 1, color: theme.text, fontSize: 14 }} placeholder="Search employee..." placeholderTextColor={theme.subtext} value={q} onChangeText={setQ} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TouchableOpacity onPress={selectShown} style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.card }]}>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Select all{q ? ' shown' : ''}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={clearShown} style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.card }]}>
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '600' }}>Clear{q ? ' shown' : ''}</Text>
          </TouchableOpacity>
          <Text style={{ color: theme.muted, fontSize: 12, marginLeft: 'auto' }}>{members.size} on this site</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4 }}>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, padding: 0, overflow: 'hidden' }]}>
          {shown.map(e => {
            const on = members.has(e.id);
            return (
              <TouchableOpacity key={e.id} onPress={() => toggle(e.id)} style={[styles.ddItem, { borderBottomColor: theme.border }]}>
                <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: on ? colors.yellow : theme.muted, backgroundColor: on ? colors.yellow : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                  {on && <Check color={colors.black} size={14} />}
                </View>
                <Text style={{ color: theme.text, fontSize: 15, flex: 1 }}>{e.full_name ?? 'Unnamed'}</Text>
              </TouchableOpacity>
            );
          })}
          {shown.length === 0 && <Text style={{ color: theme.muted, textAlign: 'center', padding: 20 }}>No employees found.</Text>}
        </View>
      </ScrollView>
    </ModalShell>
  );
}

// ── Choose which sites one employee is on ─────────────────────────────
function EmployeeSitesModal({ emp, sites, selected, theme, onClose, onSave }: any) {
  const [sel, setSel] = useState<string[]>(selected);
  const all = sites.length > 0 && sel.length === sites.length;
  const toggle = (id: string) => setSel(a => (a.includes(id) ? a.filter(x => x !== id) : [...a, id]));
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity activeOpacity={1} onPress={onClose} style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.card, borderColor: theme.border }]} onStartShouldSetResponder={() => true}>
          <Text style={{ color: theme.text, fontWeight: '800', fontSize: 16, padding: 14 }}>Sites · {emp.full_name}</Text>
          <ScrollView style={{ maxHeight: 360 }}>
            <Opt theme={theme} text="All sites" on={all} onPress={() => setSel(all ? [] : sites.map((s: Site) => s.id))} />
            {sites.map((s: Site) => (
              <Opt key={s.id} theme={theme} text={s.name} on={sel.includes(s.id)} onPress={() => toggle(s.id)} />
            ))}
          </ScrollView>
          <View style={{ flexDirection: 'row', gap: 8, padding: 14 }}>
            <TouchableOpacity style={[styles.saveBtn, { flex: 1, height: 44 }]} onPress={() => onSave(sel)}>
              <Text style={{ color: colors.black, fontWeight: '700' }}>Save</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.saveBtn, { height: 44, paddingHorizontal: 18, backgroundColor: theme.input }]} onPress={onClose}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    </Modal>
  );
}

// ── Manage the trainings tracked for one site ─────────────────────────
const VALID_PRESETS: [string, string][] = [
  ['No expiry', ''], ['6 months', '182'], ['1 year', '365'], ['2 years', '730'], ['3 years', '1095'], ['5 years', '1825'],
];

function TrainingsModal({ cols, siteId, siteName, theme, insetsTop, onClose, onChanged }: any) {
  const [name, setName] = useState('');
  const [days, setDays] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function reset() { setName(''); setDays(''); setEditId(null); }

  async function save() {
    const n = name.trim();
    if (!n) return notify('Name needed', 'Please enter the training name.');
    const d = days.trim() ? parseInt(days, 10) : null;
    if (days.trim() && (!d || d <= 0)) return notify('Days', 'Validity must be a number of days, or choose "No expiry".');
    setBusy(true);
    let error;
    if (editId) {
      const col = cols.find((c: Col) => c.id === editId) as Col;
      ({ error } = await supabase.from('training_types').update({ name: n, expiry_days: d }).in('id', col.ids));
    } else {
      ({ error } = await supabase.from('training_types').insert({ name: n, expiry_days: d, sort_order: cols.length + 1, training_site_id: siteId }));
    }
    setBusy(false);
    if (error) return notify('Error', error.message);
    reset(); onChanged();
  }
  function remove(c: Col) {
    confirm('Delete training', `Delete "${c.name}" from this site? Records already saved for it may block this.`, async () => {
      const { error } = await supabase.from('training_types').delete().in('id', c.ids);
      if (error) notify('Error', error.message); else onChanged();
    });
  }

  return (
    <ModalShell title={`${siteName} · Trainings`} onClose={onClose} theme={theme} insetsTop={insetsTop}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 19 }}>
          These are the trainings everyone on {siteName} needs, for example Medical or Induction. Say how long each one stays valid and the expiry date is worked out for you.
        </Text>

        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.label, { color: theme.subtext }]}>{editId ? 'EDIT TRAINING' : 'ADD A TRAINING'}</Text>
          <TextInput
            style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text, marginBottom: 14 }]}
            placeholder="Training name, e.g. Medical" placeholderTextColor={theme.subtext} value={name} onChangeText={setName}
          />
          <Text style={[styles.label, { color: theme.subtext }]}>VALID FOR</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {VALID_PRESETS.map(([l, v]) => {
              const on = days === v;
              return (
                <TouchableOpacity key={l} onPress={() => setDays(v)}
                  style={[styles.chip, { borderColor: on ? colors.yellow : theme.border, backgroundColor: on ? `${colors.yellow}20` : theme.input }]}>
                  <Text style={{ color: on ? colors.yellow : theme.text, fontSize: 13, fontWeight: '600' }}>{l}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TextInput
            style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text, marginBottom: 14 }]}
            placeholder="Or type a number of days" placeholderTextColor={theme.subtext}
            value={days} onChangeText={t => setDays(t.replace(/[^0-9]/g, ''))} keyboardType="number-pad"
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={[styles.saveBtn, { flex: 1, height: 46 }, busy && { opacity: 0.6 }]} onPress={save} disabled={busy}>
              <Text style={{ color: colors.black, fontWeight: '700' }}>{editId ? 'Save changes' : 'Add training'}</Text>
            </TouchableOpacity>
            {editId && (
              <TouchableOpacity style={[styles.saveBtn, { height: 46, paddingHorizontal: 18, backgroundColor: theme.input }]} onPress={reset}>
                <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {cols.length === 0 && <Text style={{ color: theme.muted, textAlign: 'center', marginTop: 12 }}>No trainings yet.</Text>}
        {cols.map((c: Col) => (
          <View key={c.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 12 }]}>
            <View>
              <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{c.name}</Text>
              <Text style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}>{c.expiry_days ? `Valid for ${c.expiry_days} days` : 'No expiry'}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <ActionBtn icon={Pencil} label="Edit" theme={theme}
                onPress={() => { setEditId(c.id); setName(c.name); setDays(c.expiry_days ? String(c.expiry_days) : ''); }} />
              <ActionBtn icon={Trash2} label="Delete" color={BAD} theme={theme} onPress={() => remove(c)} />
            </View>
          </View>
        ))}
      </ScrollView>
    </ModalShell>
  );
}

// ── Add / edit one training record ────────────────────────────────────
function RecordModal({ rec, emps, cols, theme, isDark, insetsTop, onClose, onSaved }: any) {
  const editing = rec.mode === 'edit';
  const [employeeId, setEmployeeId] = useState<string>(rec.employeeId);
  const [colId, setColId] = useState<string>(rec.colId);
  const [description, setDescription] = useState(rec.doc?.description ?? '');
  const [docDate, setDocDate] = useState(rec.doc?.document_date ?? today());
  const initCol: Col | undefined = cols.find((c: Col) => c.id === rec.colId);
  const [expiryDate, setExpiryDate] = useState<string>(
    rec.doc ? (rec.doc.expiry_date ?? '') : initCol?.expiry_days ? addDays(today(), initCol.expiry_days) : ''
  );
  const [file, setFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [saving, setSaving] = useState(false);
  const [openDd, setOpenDd] = useState<'employee' | 'type' | null>(null);

  const col: Col | undefined = cols.find((c: Col) => c.id === colId);
  const emp: Emp | undefined = emps.find((e: Emp) => e.id === employeeId);

  function recalc(c: Col | undefined, date: string) {
    if (c?.expiry_days && date) setExpiryDate(addDays(date, c.expiry_days));
    else if (c && !c.expiry_days) setExpiryDate('');
  }

  async function pickFile() {
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
      if (!r.canceled && r.assets[0]) setFile(r.assets[0]);
    } catch { notify('Error', 'Could not pick file.'); }
  }

  async function upload(f: DocumentPicker.DocumentPickerAsset) {
    const ext = (f.name.split('.').pop() ?? 'pdf').toLowerCase();
    const path = `training_${Date.now()}.${ext}`;
    const bytes = await fileToUint8Array(f.uri);
    const { error } = await supabase.storage.from('documents').upload(path, bytes, {
      contentType: f.mimeType ?? 'application/octet-stream',
    });
    if (error) throw new Error(error.message);
    return { url: supabase.storage.from('documents').getPublicUrl(path).data.publicUrl, ext };
  }

  async function save() {
    if (!employeeId) return notify('Employee needed', 'Please choose an employee.');
    if (!col) return notify('Training needed', 'Please choose the training.');
    if (!docDate) return notify('Date needed', 'Please choose the date the training was done.');
    if (!editing && !file) return notify('File needed', 'Please attach the certificate / document.');

    setSaving(true);
    try {
      const up = file ? await upload(file) : null;
      if (editing && rec.doc) {
        const patch: any = {
          description: description.trim() || null,
          document_date: docDate,
          expiry_date: expiryDate || null,
          employee_id: employeeId,
          training_type_id: col.ids[0],
          name: col.name,
        };
        if (up) { patch.file_url = up.url; patch.file_type = up.ext; }
        const { error } = await supabase.from('documents').update(patch).eq('id', rec.doc.id);
        if (error) throw new Error(error.message);
      } else {
        const { data: userData } = await supabase.auth.getUser();
        const { error } = await supabase.from('documents').insert({
          name: col.name,
          description: description.trim() || null,
          category: 'training',
          training_type_id: col.ids[0],
          file_url: up!.url,
          file_type: up!.ext,
          employee_id: employeeId,
          uploaded_by: userData.user?.id,
          visible_to_employee: true,
          document_date: docDate,
          expiry_date: expiryDate || null,
        });
        if (error) throw new Error(error.message);
      }
      onSaved();
    } catch (e: any) {
      notify('Error', e?.message ?? 'Something went wrong.');
    }
    setSaving(false);
  }

  function remove() {
    if (!rec.doc) return;
    confirm('Delete training record', `Delete "${rec.doc.name}" for ${emp?.full_name ?? 'this employee'}? This cannot be undone.`, async () => {
      const { error } = await supabase.from('documents').delete().eq('id', rec.doc.id);
      if (error) notify('Error', error.message); else onSaved();
    });
  }

  return (
    <ModalShell title={editing ? 'Edit Training' : 'Add Training'} onClose={onClose} theme={theme} insetsTop={insetsTop}>
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {rec.locked ? (
            <View style={{ marginBottom: 18 }}>
              <Text style={{ color: theme.text, fontSize: 17, fontWeight: '800' }}>{emp?.full_name ?? 'Unnamed'}</Text>
              <Text style={{ color: colors.yellow, fontSize: 14, fontWeight: '700', marginTop: 2 }}>{col?.name}</Text>
            </View>
          ) : (
            <>
              <Dd label="EMPLOYEE *" value={emp?.full_name ?? ''} placeholder="Select employee" theme={theme}
                  open={openDd === 'employee'} onToggle={() => setOpenDd(openDd === 'employee' ? null : 'employee')}>
                {emps.map((e: Emp) => (
                  <Opt key={e.id} theme={theme} text={e.full_name ?? 'Unnamed'} on={e.id === employeeId}
                       onPress={() => { setEmployeeId(e.id); setOpenDd(null); }} />
                ))}
              </Dd>
              <Dd label="TRAINING *" value={col ? `${col.name}${col.expiry_days ? ` · ${col.expiry_days} days` : ''}` : ''}
                  placeholder={cols.length ? 'Select training' : 'No trainings set up yet'} disabled={!cols.length} theme={theme}
                  open={openDd === 'type'} onToggle={() => setOpenDd(openDd === 'type' ? null : 'type')}>
                {cols.map((c: Col) => (
                  <Opt key={c.id} theme={theme} text={c.name} sub={c.expiry_days ? `${c.expiry_days} days` : 'No expiry'} on={c.id === colId}
                       onPress={() => { setColId(c.id); recalc(c, docDate); setOpenDd(null); }} />
                ))}
              </Dd>
            </>
          )}

          <Text style={[styles.label, { color: theme.subtext }]}>DATE DONE *</Text>
          <DatePickerField
            value={docDate}
            onChange={(v: string) => { setDocDate(v); recalc(col, v); }}
            isDark={isDark} theme={theme} style={{ marginBottom: 18 }}
          />

          <Text style={[styles.label, { color: theme.subtext }]}>EXPIRY DATE</Text>
          <DatePickerField value={expiryDate} onChange={setExpiryDate} placeholder="No expiry" isDark={isDark} theme={theme} />
          <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6, marginBottom: 18 }}>
            {col?.expiry_days
              ? `Set automatically: ${col.expiry_days} days after the date done. You can change it.`
              : 'Choose the training to set this automatically.'}
          </Text>

          <Text style={[styles.label, { color: theme.subtext }]}>DESCRIPTION (OPTIONAL)</Text>
          <TextInput
            style={[styles.textInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text, marginBottom: 18 }]}
            placeholder="e.g. Renewal after medical clinic visit" placeholderTextColor={theme.subtext}
            value={description} onChangeText={setDescription} multiline
          />

          <Text style={[styles.label, { color: theme.subtext }]}>{editing ? 'CERTIFICATE / DOCUMENT' : 'CERTIFICATE / DOCUMENT *'}</Text>
          {editing && rec.doc?.file_url && (
            <TouchableOpacity onPress={() => Linking.openURL(rec.doc.file_url)} style={{ marginBottom: 10 }}>
              <Text style={{ color: colors.yellow, fontWeight: '700', fontSize: 14 }}>View current certificate</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.fileBtn, { borderColor: file ? colors.yellow : theme.border, backgroundColor: theme.input }]}
            onPress={pickFile}
          >
            <Upload color={file ? colors.yellow : theme.muted} size={18} />
            <Text style={{ color: file ? theme.text : theme.subtext, flex: 1 }} numberOfLines={1}>
              {file ? file.name : editing ? 'Replace file (PDF or image)' : 'Choose PDF or image'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={save} disabled={saving}>
            {saving ? <ActivityIndicator color={colors.black} /> : <Text style={{ color: colors.black, fontWeight: '700', fontSize: 16 }}>{editing ? 'Save changes' : 'Save training'}</Text>}
          </TouchableOpacity>

          {editing && (
            <TouchableOpacity style={[styles.saveBtn, { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#ef4444', marginTop: 10 }]} onPress={remove}>
              <Text style={{ color: '#ef4444', fontWeight: '700', fontSize: 16 }}>Delete record</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </ModalShell>
  );
}

// ── Page ──────────────────────────────────────────────────────────────
export default function Training() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isDark = useColorScheme() === 'dark';
  const { can } = useAccess();
  const allowed = can('manage_training');

  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    input: isDark ? colors.gray[800] : colors.gray[100],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    muted: isDark ? colors.gray[500] : colors.gray[400],
  };

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [docs, setDocs] = useState<TDoc[]>([]);
  const [emps, setEmps] = useState<Emp[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [assign, setAssign] = useState<Record<string, string[]>>({});
  const [activeSite, setActiveSite] = useState<string>('');
  const [types, setTypes] = useState<TType[]>([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'expired' | 'soon' | 'ok'>('all');
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const [rec, setRec] = useState<Rec | null>(null);
  const [showManage, setShowManage] = useState(false);
  const [showSites, setShowSites] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  const [unitFor, setUnitFor] = useState<string | null>(null);
  const [siteEmpsFor, setSiteEmpsFor] = useState<Site | null>(null);

  useFocusEffect(useCallback(() => { load(); }, []));

  async function load() {
    const [d, e, s, a, t] = await Promise.all([
      supabase.from('documents')
        .select('id, name, description, file_url, document_date, expiry_date, employee_id, training_type_id')
        .eq('category', 'training'),
      supabase.from('profiles').select('id, full_name').neq('role', 'superuser').eq('is_archived', false).order('full_name'),
      supabase.from('training_sites').select('id, name').order('created_at').order('name'),
      supabase.from('training_employee_sites').select('employee_id, site_id'),
      supabase.from('training_types').select('id, name, expiry_days, sort_order, training_site_id').order('sort_order'),
    ]);
    if (d.error) notify('Error', d.error.message);
    if (s.error || a.error) notify('Setup needed', 'Run supabase/training_matrix.sql in Supabase to create the training sites tables.');
    setDocs((d.data as TDoc[]) ?? []);
    setEmps((e.data as Emp[]) ?? []);
    setSites((s.data as Site[]) ?? []);
    const am: Record<string, string[]> = {};
    for (const r of ((a.data as any[]) ?? [])) { if (r.site_id) (am[r.employee_id] ||= []).push(r.site_id); }
    setAssign(am);
    const siteList = (s.data as Site[]) ?? [];
    setActiveSite(cur => (cur === 'unassigned' || siteList.some(x => x.id === cur) ? cur : siteList[0]?.id ?? 'unassigned'));
    setTypes((t.data as TType[]) ?? []);
    setLoading(false);
    setRefreshing(false);
  }

  // Each site has its own list of trainings.
  const cols: Col[] = useMemo(() =>
    types
      .filter(t => t.training_site_id === activeSite)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(t => ({ id: t.id, name: t.name.trim(), expiry_days: t.expiry_days, ids: [t.id] })),
  [types, activeSite]);

  // latest record per employee + training
  const cell = useMemo(() => {
    const m: Record<string, TDoc> = {};
    for (const d of docs) {
      if (!d.employee_id || !d.training_type_id) continue;
      const k = `${d.employee_id}|${d.training_type_id}`;
      if (!m[k] || (d.document_date ?? '') > (m[k].document_date ?? '')) m[k] = d;
    }
    return m;
  }, [docs]);

  const siteById = useMemo(() => Object.fromEntries(sites.map(s => [s.id, s])), [sites]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of emps) for (const sid of assign[e.id] ?? []) c[sid] = (c[sid] ?? 0) + 1;
    return c;
  }, [emps, assign]);
  const unassignedCount = useMemo(() => emps.filter(e => !(assign[e.id]?.length)).length, [emps, assign]);
  const activeSiteObj = siteById[activeSite] as Site | undefined;
  const onUnassigned = activeSite === 'unassigned';

  // everyone on the current tab
  const baseEmps = useMemo(
    () => emps.filter(e => (onUnassigned ? !(assign[e.id]?.length) : (assign[e.id] ?? []).includes(activeSite))),
    [emps, assign, activeSite, onUnassigned],
  );

  // one entry per person with the status of each training on this site
  const people = useMemo(() => baseEmps.map(emp => {
    const items = cols.map(col => {
      const doc = cell[`${emp.id}|${col.id}`];
      return { col, doc, st: statusOf(doc, col) };
    });
    const n: Record<Kind, number> = { valid: 0, soon: 0, expired: 0, none: 0 };
    items.forEach(i => { n[i.st.kind]++; });
    const rank = n.expired ? 0 : n.soon ? 1 : n.none ? 2 : 3; // people who need attention first
    const allValid = cols.length > 0 && n.valid === cols.length;
    return { emp, items, n, rank, allValid };
  }), [baseEmps, cols, cell]);

  const tiles = useMemo(() => ({
    expired: people.filter(p => p.n.expired > 0).length,
    soon: people.filter(p => p.n.soon > 0).length,
    ok: people.filter(p => p.allValid).length,
  }), [people]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return people
      .filter(p => {
        if (q && !(p.emp.full_name ?? '').toLowerCase().includes(q)) return false;
        if (statusFilter === 'expired' && !p.n.expired) return false;
        if (statusFilter === 'soon' && !p.n.soon) return false;
        if (statusFilter === 'ok' && !p.allValid) return false;
        return true;
      })
      .sort((a, b) => a.rank - b.rank || (a.emp.full_name ?? '').localeCompare(b.emp.full_name ?? ''));
  }, [people, search, statusFilter]);

  async function saveEmployeeSites(employeeId: string, ids: string[]) {
    setUnitFor(null);
    setAssign(a => ({ ...a, [employeeId]: ids }));
    const del = await supabase.from('training_employee_sites').delete().eq('employee_id', employeeId);
    if (del.error) { notify('Error', del.error.message); load(); return; }
    if (ids.length) {
      const ins = await supabase.from('training_employee_sites').insert(ids.map(site_id => ({ employee_id: employeeId, site_id })));
      if (ins.error) notify('Error', ins.error.message);
    }
    load();
  }

  function openCell(employeeId: string, col: Col) {
    const d = cell[`${employeeId}|${col.id}`];
    setRec(d
      ? { mode: 'edit', doc: d, employeeId, colId: col.id, locked: true }
      : { mode: 'add', employeeId, colId: col.id, locked: true });
  }

  function addRecord() {
    if (!activeSiteObj) return notify('Pick a site', 'Choose a site first.');
    if (!cols.length) {
      notify('Set up trainings first', 'Add the trainings for this site first, then you can record them.');
      setShowTypes(true);
      return;
    }
    setRec({ mode: 'add', employeeId: '', colId: cols[0].id, locked: false });
  }

  const kindColor = (k: Kind) => (k === 'valid' ? OK : k === 'soon' ? SOON : k === 'expired' ? BAD : theme.muted);

  if (!allowed) {
    return (
      <View style={[styles.container, { backgroundColor: theme.background, alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <Text style={{ color: theme.subtext, textAlign: 'center' }}>You don't have access to Training.</Text>
      </View>
    );
  }

  const chip = (on: boolean) => [styles.chip, { borderColor: on ? colors.yellow : theme.border, backgroundColor: on ? `${colors.yellow}20` : theme.card }];
  const chipText = (on: boolean) => ({ color: on ? colors.yellow : theme.text, fontSize: 13, fontWeight: '600' as const });

  const Tile = ({ k, icon: Icon, color, label, value }: any) => {
    const on = statusFilter === k;
    return (
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => setStatusFilter(on ? 'all' : k)}
        style={[styles.tile, { backgroundColor: theme.card, borderColor: on ? color : theme.border, borderWidth: on ? 2 : 1 }]}
      >
        <Icon color={color} size={18} />
        <Text style={{ color: theme.text, fontSize: 24, fontWeight: '800', marginTop: 4 }}>{value}</Text>
        <Text style={{ color: theme.subtext, fontSize: 12, fontWeight: '600', textAlign: 'center' }}>{label}</Text>
      </TouchableOpacity>
    );
  };

  const Step = ({ n, title, desc }: { n: number; title: string; desc: string }) => (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={styles.stepNum}><Text style={{ color: colors.black, fontWeight: '800' }}>{n}</Text></View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 15 }}>{title}</Text>
        <Text style={{ color: theme.subtext, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{desc}</Text>
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 12, backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={{ width: 70 }}>
          <ArrowLeft color={colors.yellow} size={24} />
        </TouchableOpacity>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <GraduationCap color={colors.yellow} size={20} />
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>Training</Text>
        </View>
        <View style={{ width: 70, alignItems: 'flex-end' }}>
          <TouchableOpacity style={[styles.manageBtn, { backgroundColor: theme.input }]} onPress={() => setShowManage(true)}>
            <Settings color={colors.yellow} size={16} />
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>Manage</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color={colors.yellow} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.yellow} />}
        >
          {/* First-time guide */}
          {sites.length === 0 && (
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 16, padding: 18 }]}>
              <View>
                <Text style={{ color: theme.text, fontSize: 18, fontWeight: '800' }}>Let's set up Training</Text>
                <Text style={{ color: theme.subtext, fontSize: 13, marginTop: 4 }}>It only takes a minute. Do these in order:</Text>
              </View>
              <Step n={1} title="Add a site" desc="A site is a group, like a mine or a department." />
              <Step n={2} title="Add its trainings" desc="For example Medical, Induction, Working at Heights. Say how long each one is valid." />
              <Step n={3} title="Choose who works there" desc="Pick the employees that belong to the site." />
              <Step n={4} title="Record training" desc="Upload the certificate and the expiry date is worked out for you." />
              <TouchableOpacity style={styles.saveBtn} onPress={() => setShowSites(true)}>
                <Text style={{ color: colors.black, fontWeight: '800', fontSize: 16 }}>Add your first site</Text>
              </TouchableOpacity>
            </View>
          )}

          {sites.length > 0 && (
            <>
              {/* Site picker */}
              <Text style={[styles.sectionLabel, { color: theme.subtext }]}>SITE</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
                {([...sites.map(s => [s.id, `${s.name} (${counts[s.id] ?? 0})`]), ['unassigned', `Not on a site (${unassignedCount})`]] as [string, string][]).map(([k, l]) => (
                  <TouchableOpacity key={k} onPress={() => { setActiveSite(k); setStatusFilter('all'); }} style={chip(activeSite === k)}>
                    <Text style={chipText(activeSite === k)}>{l}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Main action */}
              {!onUnassigned && (
                <TouchableOpacity style={styles.primaryBtn} onPress={addRecord} activeOpacity={0.85}>
                  <Plus color={colors.black} size={20} />
                  <Text style={{ color: colors.black, fontWeight: '800', fontSize: 16 }}>Record a training</Text>
                </TouchableOpacity>
              )}

              {/* Needs setup */}
              {activeSiteObj && cols.length === 0 && (
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                  <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>No trainings for {activeSiteObj.name} yet</Text>
                  <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 18 }}>
                    Add the trainings people on this site need, like Medical or Induction.
                  </Text>
                  <TouchableOpacity style={[styles.saveBtn, { height: 46 }]} onPress={() => setShowTypes(true)}>
                    <Text style={{ color: colors.black, fontWeight: '800' }}>Add trainings</Text>
                  </TouchableOpacity>
                </View>
              )}
              {activeSiteObj && baseEmps.length === 0 && (
                <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
                  <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>Nobody is on {activeSiteObj.name} yet</Text>
                  <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 18 }}>Choose which employees work on this site.</Text>
                  <TouchableOpacity style={[styles.saveBtn, { height: 46 }]} onPress={() => setSiteEmpsFor(activeSiteObj)}>
                    <Text style={{ color: colors.black, fontWeight: '800' }}>Choose people</Text>
                  </TouchableOpacity>
                </View>
              )}
              {onUnassigned && (
                <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 18 }}>
                  These employees are not on any site yet. Choose a site for each person to start tracking their training.
                </Text>
              )}

              {/* At-a-glance counts, tap one to filter */}
              {activeSiteObj && cols.length > 0 && baseEmps.length > 0 && (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Tile k="expired" icon={AlertTriangle} color={BAD} label="Expired" value={tiles.expired} />
                  <Tile k="soon" icon={Clock} color={SOON} label="Expiring soon" value={tiles.soon} />
                  <Tile k="ok" icon={CheckCircle} color={OK} label="Up to date" value={tiles.ok} />
                </View>
              )}

              {baseEmps.length > 0 && (
                <View style={[styles.search, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <Search color={theme.muted} size={16} />
                  <TextInput
                    style={{ flex: 1, color: theme.text, fontSize: 14 }}
                    placeholder="Search employee..." placeholderTextColor={theme.subtext}
                    value={search} onChangeText={setSearch}
                  />
                  {!!search && <TouchableOpacity onPress={() => setSearch('')} hitSlop={8}><X color={theme.muted} size={16} /></TouchableOpacity>}
                </View>
              )}

              {statusFilter !== 'all' && (
                <TouchableOpacity onPress={() => setStatusFilter('all')} style={{ alignSelf: 'flex-start' }}>
                  <Text style={{ color: colors.yellow, fontWeight: '700', fontSize: 13 }}>
                    Showing: {statusFilter === 'expired' ? 'expired' : statusFilter === 'soon' ? 'expiring soon' : 'up to date'} · Show everyone
                  </Text>
                </TouchableOpacity>
              )}

              {/* People */}
              {rows.map(p => {
                const e = p.emp;
                const mine = assign[e.id] ?? [];
                const unitText = mine.length === 0 ? '' : sites.length > 1 && mine.length === sites.length ? 'All sites' : mine.map(id => siteById[id]?.name).filter(Boolean).join(', ');
                const worst = p.rank === 0 ? BAD : p.rank === 1 ? SOON : p.rank === 2 ? theme.muted : OK;
                const isOpen = !!open[e.id];

                if (onUnassigned) {
                  return (
                    <View key={e.id} style={[styles.pCard, { backgroundColor: theme.card, borderColor: theme.border, borderLeftColor: theme.muted, padding: 14, gap: 10 }]}>
                      <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }}>{e.full_name ?? 'Unnamed'}</Text>
                      <View style={{ flexDirection: 'row' }}>
                        <ActionBtn icon={MapPin} label="Choose site" color="#3b82f6" theme={theme} onPress={() => setUnitFor(e.id)} />
                      </View>
                    </View>
                  );
                }

                return (
                  <View key={e.id} style={[styles.pCard, { backgroundColor: theme.card, borderColor: theme.border, borderLeftColor: worst }]}>
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={() => setOpen(o => ({ ...o, [e.id]: !o[e.id] }))}
                      style={styles.pHead}
                    >
                      <View style={{ flex: 1, gap: 8 }}>
                        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '800' }} numberOfLines={1}>{e.full_name ?? 'Unnamed'}</Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                          {cols.length === 0 && <Text style={{ color: theme.muted, fontSize: 12 }}>No trainings set up</Text>}
                          {p.n.expired > 0 && <Pill color={BAD} text={`${p.n.expired} expired`} />}
                          {p.n.soon > 0 && <Pill color={SOON} text={`${p.n.soon} expiring soon`} />}
                          {p.n.none > 0 && <Pill color={theme.muted} text={`${p.n.none} not done`} />}
                          {p.allValid && <Pill color={OK} text="All up to date" />}
                        </View>
                      </View>
                      {isOpen ? <ChevronUp color={theme.muted} size={20} /> : <ChevronDown color={theme.muted} size={20} />}
                    </TouchableOpacity>

                    {isOpen && (
                      <View style={{ borderTopWidth: 1, borderTopColor: theme.border }}>
                        {p.items.map(({ col, doc, st }) => (
                          <TouchableOpacity
                            key={col.id}
                            activeOpacity={0.7}
                            onPress={() => openCell(e.id, col)}
                            style={[styles.iRow, { borderBottomColor: theme.border }]}
                          >
                            <View style={[styles.dot, { backgroundColor: kindColor(st.kind) }]} />
                            <View style={{ flex: 1 }}>
                              <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 }}>{col.name}</Text>
                              <Text style={{ color: st.kind === 'none' ? theme.muted : kindColor(st.kind), fontSize: 13, marginTop: 2, fontWeight: '600' }}>{st.text}</Text>
                              {!!doc?.document_date && <Text style={{ color: theme.muted, fontSize: 12, marginTop: 1 }}>Done {fmt(doc.document_date)}</Text>}
                            </View>
                            <View style={[styles.rowBtn, doc ? { borderColor: theme.border, backgroundColor: theme.input } : { borderColor: colors.yellow, backgroundColor: colors.yellow }]}>
                              <Text style={{ color: doc ? theme.text : colors.black, fontSize: 13, fontWeight: '700' }}>{doc ? 'Update' : 'Add'}</Text>
                            </View>
                          </TouchableOpacity>
                        ))}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
                          <Text style={{ color: theme.muted, fontSize: 12, flex: 1 }} numberOfLines={2}>Site: {unitText || 'none'}</Text>
                          <ActionBtn icon={MapPin} label="Change site" theme={theme} onPress={() => setUnitFor(e.id)} />
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}

              {baseEmps.length > 0 && rows.length === 0 && (
                <Text style={{ color: theme.muted, textAlign: 'center', marginTop: 16 }}>No employees match.</Text>
              )}
            </>
          )}
        </ScrollView>
      )}

      {showManage && (
        <ManageSheet
          siteName={activeSiteObj?.name} theme={theme}
          onClose={() => setShowManage(false)}
          onTrainings={() => { setShowManage(false); setShowTypes(true); }}
          onSites={() => { setShowManage(false); setShowSites(true); }}
        />
      )}
      {unitFor && (
        <EmployeeSitesModal
          emp={emps.find(e => e.id === unitFor)} sites={sites} selected={assign[unitFor] ?? []} theme={theme}
          onClose={() => setUnitFor(null)} onSave={(ids: string[]) => saveEmployeeSites(unitFor, ids)}
        />
      )}
      {rec && (
        <RecordModal
          key={`${rec.mode}-${rec.doc?.id ?? rec.employeeId}-${rec.colId}`}
          rec={rec} emps={baseEmps} cols={cols} theme={theme} isDark={isDark} insetsTop={insets.top}
          onClose={() => setRec(null)}
          onSaved={() => { setRec(null); load(); }}
        />
      )}
      {showSites && (
        <SitesModal sites={sites} counts={counts} theme={theme} insetsTop={insets.top}
          onClose={() => setShowSites(false)} onChanged={load} onAssign={(site: Site) => setSiteEmpsFor(site)} />
      )}
      {siteEmpsFor && (
        <SiteEmployeesModal
          site={siteEmpsFor} emps={emps} theme={theme} insetsTop={insets.top}
          memberIds={emps.filter(e => (assign[e.id] ?? []).includes(siteEmpsFor.id)).map(e => e.id)}
          onClose={() => setSiteEmpsFor(null)} onChanged={load}
        />
      )}
      {showTypes && activeSiteObj && (
        <TrainingsModal cols={cols} siteId={activeSite} siteName={activeSiteObj.name} theme={theme} insetsTop={insets.top}
          onClose={() => setShowTypes(false)} onChanged={load} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 14, borderBottomWidth: 1 },
  body: { padding: 16, gap: 14, width: '100%', maxWidth: 900, alignSelf: 'center', paddingBottom: 60 },
  manageBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 18, paddingHorizontal: 12, height: 36 },
  sectionLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginBottom: -6 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.yellow, borderRadius: 14, height: 52 },
  addSiteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.yellow, borderRadius: 12, paddingHorizontal: 16, height: 48 },
  tile: { flex: 1, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center' },
  stepNum: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.yellow, alignItems: 'center', justifyContent: 'center' },
  pCard: { borderWidth: 1, borderLeftWidth: 5, borderRadius: 16, overflow: 'hidden' },
  pHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  iRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  rowBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  actBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  manageItem: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderRadius: 14, padding: 14 },
  manageIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.yellow, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 6 },
  textInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, minHeight: 48 },
  ddBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, height: 48, gap: 8 },
  ddList: { borderWidth: 1, borderRadius: 12, marginTop: 6, overflow: 'hidden' },
  ddItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, gap: 8 },
  fileBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, height: 48, marginBottom: 22 },
  saveBtn: { backgroundColor: colors.yellow, borderRadius: 14, height: 52, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  sheet: { width: '100%', maxWidth: 420, borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
});
