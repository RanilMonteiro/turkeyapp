import { useState, useEffect } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, TextInput,
  useColorScheme, ActivityIndicator, Platform, KeyboardAvoidingView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, Camera, Paperclip, X, CheckCircle, ChevronDown } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import SignatureModal from '../components/SignatureModal';
import DatePickerField from '../components/DatepickerField';
import TimePickerField from '../components/TimePickerField';
import { supabase } from '../lib/supabase';
import { notify } from '../lib/notify';
import { uploadSignatureDataUrl } from '../lib/signatureImage';
import { calcHours, fmtHours } from '../lib/callouts';
import { startApprovalChain } from '../lib/approvals';
import { OT_CATEGORY, OtData, OtKind, OtVehicle, KIND_LABEL, buildFormData } from '../lib/overtimeForm';

// Overtime Form for a PRIVATE callout (arranged directly between the technician
// and the company). Saved as a normal form submission so it goes through the
// same approval chain as every other form.

const colors = {
  yellow: '#fbbf24', white: '#ffffff', black: '#000000',
  gray: { 50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};
const OK = '#10b981';
const BAD = '#ef4444';

const pad = (n: number) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

async function fileToUint8Array(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    return new Uint8Array(await blob.arrayBuffer());
  }
  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}

type UiTheme = { card: string; border: string; input: string; text: string; subtext: string; muted: string };

// Defined OUTSIDE the screen so typing never remounts them (which would drop keyboard focus).
// One row of the form: small grey label, the control, and a divider line underneath (same as the other forms).
function Group({ theme, label, last, children }: { theme: UiTheme; label: string; last?: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.fieldGroup, !last && { borderBottomWidth: 1, borderBottomColor: theme.border }]}>
      <Text style={[styles.fieldLabel, { color: theme.subtext }]}>{label}</Text>
      {children}
    </View>
  );
}
function TextField({ theme, value, onChange, placeholder, autoCapitalize }: any) {
  return (
    <TextInput
      style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
      value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={theme.muted}
      autoCapitalize={autoCapitalize}
    />
  );
}
// Same dropdown the other forms use: tap to open the list, tap an option to pick it.
function Dropdown({ theme, value, options, placeholder, open, onToggle, onSelect, scroll }: {
  theme: UiTheme; value: string | null; options: string[]; placeholder: string;
  open: boolean; onToggle: () => void; onSelect: (v: string) => void; scroll?: boolean;
}) {
  const items = options.map(o => (
    <TouchableOpacity
      key={o}
      style={[styles.dropdownItem, { borderBottomColor: theme.border }, value === o && { backgroundColor: `${colors.yellow}20` }]}
      onPress={() => onSelect(o)}
    >
      <Text style={[styles.dropdownItemText, { color: value === o ? colors.yellow : theme.text }]}>{o}</Text>
    </TouchableOpacity>
  ));
  return (
    <>
      <TouchableOpacity style={[styles.pickerBtn, { backgroundColor: theme.input, borderColor: theme.border }]} onPress={onToggle}>
        <Text style={[styles.pickerBtnText, { color: value ? theme.text : theme.muted }]}>{value ?? placeholder}</Text>
        <ChevronDown color={theme.muted} size={16} />
      </TouchableOpacity>
      {open && (
        <View style={[styles.dropdown, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {scroll ? <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>{items}</ScrollView> : items}
        </View>
      )}
    </>
  );
}

export default function OvertimeFormScreen({ mode = 'technician' }: { mode?: 'technician' | 'admin' }) {
  const isAdminMode = mode === 'admin';
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';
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
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [fieldIdByLabel, setFieldIdByLabel] = useState<Record<string, string>>({});
  const [userId, setUserId] = useState('');
  // Admin mode: pick which person the form is for
  const [people, setPeople] = useState<{ id: string; full_name: string }[]>([]);
  const [personId, setPersonId] = useState('');
  const [personSearch, setPersonSearch] = useState('');
  const [personOpen, setPersonOpen] = useState(false);
  const targetId = isAdminMode ? personId : userId;

  const [clientName, setClientName] = useState('');
  const [date, setDate] = useState(todayStr());
  const [siteName, setSiteName] = useState('');
  const [requester, setRequester] = useState('');
  const [firstName, setFirstName] = useState('');
  const [surname, setSurname] = useState('');
  const [clockCard, setClockCard] = useState('');
  const [tam, setTam] = useState('');
  const [clientRef, setClientRef] = useState('');
  const [invoice, setInvoice] = useState('');
  const [isCallout, setIsCallout] = useState<boolean | null>(null);
  const [vehicleCount, setVehicleCount] = useState(0);
  const [vehicles, setVehicles] = useState<OtVehicle[]>([]);
  const [kind, setKind] = useState<OtKind | null>(null);
  const [times, setTimes] = useState<Record<OtKind, { start: string; end: string }>>({
    normal: { start: '', end: '' }, saturday: { start: '', end: '' }, sunday: { start: '', end: '' },
  });
  const [slip, setSlip] = useState<{ url: string; name: string } | null>(null);
  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [showSign, setShowSign] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { init(); }, []);

  async function init() {
    const { data: u } = await supabase.auth.getUser();
    const uid = u.user?.id ?? '';
    setUserId(uid);

    const { data: tmpl } = await supabase.from('form_templates').select('id').eq('category', OT_CATEGORY).limit(1).maybeSingle();
    if (tmpl?.id) {
      setTemplateId(tmpl.id);
      const { data: fields } = await supabase.from('form_fields').select('id, label').eq('template_id', tmpl.id);
      setFieldIdByLabel(Object.fromEntries((fields ?? []).map((f: any) => [f.label, f.id])));
    }

    if (isAdminMode) {
      // Admins / HR see everyone their access allows (RLS decides who that is)
      const { data: list } = await supabase.from('profiles').select('id, full_name').eq('is_archived', false).order('full_name');
      setPeople(((list as any[]) ?? []).filter(x => !!x.full_name));
    } else {
      // Pre-fill name from the profile (still editable)
      const { data: p } = await supabase.from('profiles').select('full_name').eq('id', uid).single();
      fillName(p?.full_name ?? '');
    }
    setLoading(false);
  }

  function fillName(full: string) {
    const parts = full.trim().split(/\s+/).filter(Boolean);
    setFirstName(parts[0] ?? '');
    setSurname(parts.length > 1 ? parts[parts.length - 1] : '');
  }
  function selectPerson(p: { id: string; full_name: string }) {
    setPersonId(p.id); setPersonOpen(false); setPersonSearch(''); fillName(p.full_name);
  }

  // Keep what was typed when the number of vehicles changes
  function chooseVehicleCount(n: number) {
    setVehicleCount(n);
    setVehicles(prev => Array.from({ length: n }, (_, i) => prev[i] ?? { number: '', result: '' }));
  }
  function setVehicle(i: number, patch: Partial<OtVehicle>) {
    setVehicles(prev => prev.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));
  }
  function setTime(k: OtKind, which: 'start' | 'end', v: string) {
    setTimes(t => ({ ...t, [k]: { ...t[k], [which]: v } }));
  }

  // ---- Slip photo: camera OR gallery, compulsory ----
  async function uploadSlip(uri: string, mime?: string | null) {
    setUploadingSlip(true);
    try {
      const m = mime ?? 'image/jpeg';
      const ext = (m.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg');
      const fileName = `overtime_slip_${targetId || userId}_${Date.now()}.${ext}`;
      const bytes = await fileToUint8Array(uri);
      const { error } = await supabase.storage.from('documents').upload(fileName, bytes, { contentType: m });
      if (error) { notify('Upload error', error.message); return; }
      const { data } = supabase.storage.from('documents').getPublicUrl(fileName);
      setSlip({ url: data.publicUrl, name: `Slip ${new Date().toLocaleDateString('en-ZA')}.${ext}` });
    } catch (e: any) {
      notify('Error', e?.message ?? 'Could not upload the photo.');
    } finally {
      setUploadingSlip(false);
    }
  }
  async function takeSlipPhoto() {
    // On the web the browser asks for the camera itself (on a phone it opens the camera app).
    if (Platform.OS !== 'web') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { notify('Permission needed', 'Please allow camera access to take a photo of the slip.'); return; }
    }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
    if (!r.canceled && r.assets[0]) uploadSlip(r.assets[0].uri, r.assets[0].mimeType);
  }
  async function pickSlipFromGallery() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
    if (!r.canceled && r.assets[0]) uploadSlip(r.assets[0].uri, r.assets[0].mimeType);
  }

  async function onSigned(dataUrl: string) {
    const url = await uploadSignatureDataUrl(dataUrl, `overtime_sig_${targetId || userId}_${Date.now()}`);
    if (!url) { notify('Error', 'Could not save the signature. Please try again.'); return; }
    setSignatureUrl(url);
    setShowSign(false);
  }

  const picked = kind ? times[kind] : null;
  const hours = picked ? calcHours(picked.start, picked.end) : null;

  async function submit() {
    if (isAdminMode && !personId) return notify('Missing info', 'Please choose the technician this form is for.');
    if (!templateId) return notify('Setup needed', 'The overtime form has not been set up yet. Ask your admin to run overtime_form.sql.');
    const need = (v: string, name: string) => { if (!v.trim()) { notify('Missing info', `Please fill in: ${name}.`); return false; } return true; };
    if (!need(clientName, 'Client name')) return;
    if (!date) return notify('Missing info', 'Please choose the date.');
    if (!need(siteName, 'Site name')) return;
    if (!need(requester, 'Requester')) return;
    if (!need(firstName, 'Technician first name')) return;
    if (!need(surname, 'Technician surname')) return;
    if (!need(clockCard, 'Clock card number')) return;
    if (!need(tam, 'TAM job number')) return;
    if (!need(clientRef, 'Client reference number')) return;
    if (!need(invoice, 'Turnkey invoice number')) return;
    if (isCallout === null) return notify('Missing info', 'Please choose Yes or No for "Callout".');
    if (vehicleCount < 1) return notify('Missing info', 'Please choose how many vehicles.');
    for (let i = 0; i < vehicles.length; i++) {
      if (!vehicles[i].number.trim()) return notify('Missing info', `Please enter the TMM / vehicle number for vehicle ${i + 1}.`);
      if (!vehicles[i].result) return notify('Missing info', `Please choose Pass or Fail for vehicle ${i + 1}.`);
    }
    if (!kind) return notify('Missing info', 'Please choose Normal time, Saturday time or Sunday time.');
    const t = times[kind];
    if (!t.start || !t.end) return notify('Missing info', `Please choose the start and end time for ${KIND_LABEL[kind]}.`);
    const h = calcHours(t.start, t.end);
    if (!h || h <= 0) return notify('Check the times', 'The end time must be after the start time.');
    if (!slip) return notify('Slip needed', 'Please take or upload a photo of the slip. It is compulsory.');
    if (!signatureUrl) return notify('Signature needed', 'Please sign the form.');

    const data: OtData = {
      client_name: clientName.trim(), date, site_name: siteName.trim(), requester: requester.trim(),
      tech_first_name: firstName.trim(), tech_surname: surname.trim(), clock_card_number: clockCard.trim(),
      tam_job_number: tam.trim(), client_reference_number: clientRef.trim(), turnkey_invoice_number: invoice.trim(),
      callout: isCallout,
      vehicles: vehicles.map(v => ({ number: v.number.trim(), result: v.result })),
      overtime: { kind, start: t.start, end: t.end, hours: h },
      slip, signature_url: signatureUrl,
    };

    setSubmitting(true);
    const { data: u } = await supabase.auth.getUser();
    const uid = u.user?.id;
    const employeeId = isAdminMode ? personId : uid;

    const { data: submission, error } = await supabase
      .from('form_submissions')
      .insert({
        template_id: templateId,
        employee_id: employeeId,
        submitted_by: uid,
        form_data: buildFormData(fieldIdByLabel, data),
        status: 'pending',
      })
      .select()
      .single();

    if (error || !submission) {
      setSubmitting(false);
      return notify('Error', error?.message ?? 'Could not submit the form.');
    }

    // Start the approval chain HR set up for this technician
    const who = people.find(p => p.id === personId)?.full_name ?? 'this technician';
    const res = await startApprovalChain(submission.id, employeeId as string, templateId);
    let warning = '';
    if (res.error) warning = 'The form was submitted, but the approval could not be started. Please contact HR.';
    else if (res.steps === 0) {
      warning = isAdminMode
        ? `The form was saved, but no approver has been set up for ${who} yet. Ask HR to set up their approval chain so it can be approved.`
        : 'Your form was saved, but no approver has been set up for you yet. Please contact HR so it can be approved.';
    }

    setSubmitting(false);
    notify('Submitted', warning || (isAdminMode ? `Overtime form for ${who} was sent for approval.` : 'Your overtime form was sent for approval.'), () => router.back());
  }

  if (loading) {
    return <View style={[styles.centered, { backgroundColor: theme.background }]}><ActivityIndicator color={colors.yellow} size="large" /></View>;
  }
  if (!templateId) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.background, padding: 24 }]}>
        <Text style={{ color: theme.text, fontWeight: '800', fontSize: 17, textAlign: 'center' }}>Overtime form not set up</Text>
        <Text style={{ color: theme.subtext, textAlign: 'center', marginTop: 8 }}>An admin needs to run overtime_form.sql in Supabase first.</Text>
        <TouchableOpacity style={[styles.primary, { marginTop: 20, paddingHorizontal: 30 }]} onPress={() => router.back()}>
          <Text style={{ color: colors.black, fontWeight: '800' }}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const vehicleOptions = Array.from({ length: 20 }, (_, i) => String(i + 1));
  const kindOptions = (['normal', 'saturday', 'sunday'] as OtKind[]).map(k => KIND_LABEL[k]);
  const toggleDd = (key: string) => setOpenDropdown(openDropdown === key ? null : key);
  const photoBox = { borderColor: colors.yellow };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={[styles.container, { backgroundColor: theme.background }]} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}><ArrowLeft color={colors.yellow} size={24} /></TouchableOpacity>
          <Text style={[styles.headerTitle, { color: theme.text }]}>{isAdminMode ? 'Overtime Form (for technician)' : 'Overtime Form'}</Text>
          <View style={{ width: 24 }} />
        </View>

        <View style={[styles.descCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.description, { color: theme.subtext }]}>
            {isAdminMode
              ? 'Fill in an overtime form for a private callout on behalf of a technician. Choose the technician first. It is sent for approval once you submit.'
              : 'For a private callout you arranged directly with the company. It is sent for approval once you submit.'}
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {isAdminMode && (
            <Group theme={theme} label="TECHNICIAN (WHO IS THIS FORM FOR?) *">
              <TouchableOpacity
                style={[styles.pickerBtn, { backgroundColor: theme.input, borderColor: theme.border }]}
                onPress={() => setPersonOpen(o => !o)}
              >
                <Text style={[styles.pickerBtnText, { color: personId ? theme.text : theme.muted }]}>
                  {personId ? (people.find(p => p.id === personId)?.full_name ?? 'Selected') : 'Choose a person'}
                </Text>
                <ChevronDown color={theme.muted} size={16} />
              </TouchableOpacity>
              {personOpen && (
                <View style={[styles.dropdown, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <TextInput
                    style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text, margin: 8 }]}
                    value={personSearch} onChangeText={setPersonSearch}
                    placeholder="Search by name..." placeholderTextColor={theme.muted}
                  />
                  <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                    {people.filter(p => p.full_name.toLowerCase().includes(personSearch.trim().toLowerCase())).map(p => (
                      <TouchableOpacity
                        key={p.id}
                        style={[styles.dropdownItem, { borderBottomColor: theme.border }, personId === p.id && { backgroundColor: `${colors.yellow}20` }]}
                        onPress={() => selectPerson(p)}
                      >
                        <Text style={[styles.dropdownItemText, { color: personId === p.id ? colors.yellow : theme.text }]}>{p.full_name}</Text>
                      </TouchableOpacity>
                    ))}
                    {people.length === 0 && <Text style={{ color: theme.muted, padding: 14 }}>No people found.</Text>}
                  </ScrollView>
                </View>
              )}
            </Group>
          )}
          <Group theme={theme} label="CLIENT NAME *"><TextField theme={theme} value={clientName} onChange={setClientName} /></Group>
          <Group theme={theme} label="DATE *">
            <DatePickerField value={date} onChange={setDate} placeholder="Select date" isDark={isDark} theme={theme} />
          </Group>
          <Group theme={theme} label="SITE NAME *"><TextField theme={theme} value={siteName} onChange={setSiteName} /></Group>
          <Group theme={theme} label="REQUESTER *"><TextField theme={theme} value={requester} onChange={setRequester} /></Group>
          <Group theme={theme} label="TECHNICIAN FIRST NAME *"><TextField theme={theme} value={firstName} onChange={setFirstName} /></Group>
          <Group theme={theme} label="TECHNICIAN SURNAME *"><TextField theme={theme} value={surname} onChange={setSurname} /></Group>
          <Group theme={theme} label="CLOCK CARD NUMBER *"><TextField theme={theme} value={clockCard} onChange={setClockCard} /></Group>
          <Group theme={theme} label="TAM JOB NUMBER *"><TextField theme={theme} value={tam} onChange={setTam} /></Group>
          <Group theme={theme} label="CLIENT REFERENCE NUMBER *"><TextField theme={theme} value={clientRef} onChange={setClientRef} /></Group>
          <Group theme={theme} label="TURNKEY INVOICE NUMBER *"><TextField theme={theme} value={invoice} onChange={setInvoice} /></Group>

          <Group theme={theme} label="CALLOUT? *">
            <Dropdown
              theme={theme} placeholder="Select an option" options={['Yes', 'No']}
              value={isCallout === null ? null : isCallout ? 'Yes' : 'No'}
              open={openDropdown === 'callout'} onToggle={() => toggleDd('callout')}
              onSelect={v => { setIsCallout(v === 'Yes'); setOpenDropdown(null); }}
            />
          </Group>

          <Group theme={theme} label="HOW MANY VEHICLES? *">
            <Dropdown
              theme={theme} placeholder="Select number of vehicles" options={vehicleOptions} scroll
              value={vehicleCount > 0 ? String(vehicleCount) : null}
              open={openDropdown === 'vehicles'} onToggle={() => toggleDd('vehicles')}
              onSelect={v => { chooseVehicleCount(Number(v)); setOpenDropdown(null); }}
            />
          </Group>

          {vehicles.map((v, i) => (
            <Group key={i} theme={theme} label={`VEHICLE ${i + 1}: TMM / VEHICLE NUMBER *`}>
              <TextField
                theme={theme} value={v.number} onChange={(t: string) => setVehicle(i, { number: t })}
                placeholder="e.g. TMM 123" autoCapitalize="characters"
              />
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                {(['pass', 'fail'] as const).map(r => {
                  const on = v.result === r;
                  const c = r === 'pass' ? OK : BAD;
                  return (
                    <TouchableOpacity key={r} onPress={() => setVehicle(i, { result: r })}
                      style={[styles.pf, { borderColor: on ? c : theme.border, backgroundColor: on ? `${c}20` : theme.input }]}>
                      <Text style={{ color: on ? c : theme.text, fontWeight: '600', fontSize: 14 }}>{r === 'pass' ? 'Pass' : 'Fail'}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </Group>
          ))}

          <Group theme={theme} label="OVERTIME TYPE *">
            <Dropdown
              theme={theme} placeholder="Select an option" options={kindOptions}
              value={kind ? KIND_LABEL[kind] : null}
              open={openDropdown === 'kind'} onToggle={() => toggleDd('kind')}
              onSelect={v => { setKind((['normal', 'saturday', 'sunday'] as OtKind[]).find(k => KIND_LABEL[k] === v) ?? null); setOpenDropdown(null); }}
            />
          </Group>

          {kind && (
            <>
              <Group theme={theme} label="START TIME *">
                <TimePickerField value={times[kind].start} onChange={(v: string) => setTime(kind, 'start', v)} isDark={isDark} theme={theme} />
              </Group>
              <Group theme={theme} label="END TIME *">
                <TimePickerField value={times[kind].end} onChange={(v: string) => setTime(kind, 'end', v)} isDark={isDark} theme={theme} />
                {!!times[kind].start && !!times[kind].end && (
                  <Text style={{ color: hours && hours > 0 ? OK : BAD, fontWeight: '600', fontSize: 14, marginTop: 10 }}>
                    {hours && hours > 0 ? `${fmtHours(hours)} of ${KIND_LABEL[kind].toLowerCase()}` : 'End time must be after start time'}
                  </Text>
                )}
              </Group>
            </>
          )}

          <Group theme={theme} label="SLIP PHOTO *">
            <Text style={[styles.hint, { color: '#f59e0b' }]}>Required</Text>
            {slip ? (
              <View style={[styles.attachedBox, { borderColor: OK, backgroundColor: theme.input }]}>
                <CheckCircle color={OK} size={18} />
                <Text style={[styles.attachedText, { color: theme.text }]} numberOfLines={1}>{slip.name}</Text>
                <TouchableOpacity onPress={() => setSlip(null)} style={{ padding: 4 }}><X color={BAD} size={18} /></TouchableOpacity>
              </View>
            ) : uploadingSlip ? (
              <ActivityIndicator color={colors.yellow} style={{ marginVertical: 20 }} />
            ) : (
              <>
                <TouchableOpacity style={[styles.attachBox, photoBox, { marginBottom: 10 }]} onPress={takeSlipPhoto}>
                  <Camera color={colors.yellow} size={20} />
                  <Text style={[styles.attachBoxText, { color: colors.yellow }]}>Take a photo</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.attachBox, photoBox]} onPress={pickSlipFromGallery}>
                  <Paperclip color={colors.yellow} size={20} />
                  <Text style={[styles.attachBoxText, { color: colors.yellow }]}>{Platform.OS === 'web' ? 'Choose a photo' : 'Choose from gallery'}</Text>
                </TouchableOpacity>
              </>
            )}
          </Group>

          <Group theme={theme} label="SIGNATURE *" last>
            {signatureUrl ? (
              <View>
                <View style={[styles.signedBox, { borderColor: OK }]}>
                  <Text style={styles.signedText}>✓ Signature captured</Text>
                </View>
                <TouchableOpacity style={[styles.clearBtn, { borderColor: theme.border }]} onPress={() => setSignatureUrl(null)}>
                  <Text style={{ color: theme.subtext, fontSize: 14 }}>Clear & redo</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity style={[styles.signBox, { borderColor: colors.yellow }]} onPress={() => setShowSign(true)}>
                <Text style={[styles.signBoxText, { color: colors.yellow }]}>Tap to sign</Text>
              </TouchableOpacity>
            )}
          </Group>
        </View>

        <TouchableOpacity style={[styles.submitBtn, submitting && { opacity: 0.6 }]} onPress={submit} disabled={submitting || uploadingSlip}>
          {submitting ? <ActivityIndicator color={colors.black} /> : <Text style={styles.submitBtnText}>Submit for approval</Text>}
        </TouchableOpacity>
      </ScrollView>

      <SignatureModal
        visible={showSign}
        onCancel={() => setShowSign(false)}
        onSigned={onSigned}
        theme={{ background: theme.background, text: theme.text, subtext: theme.subtext, border: theme.border }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingBottom: 48, width: '100%', maxWidth: 700, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20 },
  headerTitle: { fontSize: 18, fontWeight: '700', flex: 1, textAlign: 'center' },
  descCard: { margin: 16, marginBottom: 0, padding: 16, borderRadius: 14, borderWidth: 1 },
  description: { fontSize: 14, lineHeight: 20 },
  card: { margin: 16, borderRadius: 20, padding: 20, borderWidth: 1 },
  fieldGroup: { paddingVertical: 16 },
  fieldLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, marginBottom: 10 },
  hint: { fontSize: 12, marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  pickerBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, height: 52, gap: 10 },
  pickerBtnText: { flex: 1, fontSize: 15 },
  dropdown: { borderWidth: 1, borderRadius: 12, marginTop: 4, overflow: 'hidden' },
  dropdownItem: { padding: 14, borderBottomWidth: 1 },
  dropdownItemText: { fontSize: 15 },
  pf: { flex: 1, height: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  attachBox: { height: 90, borderWidth: 2, borderRadius: 12, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 8 },
  attachBoxText: { fontSize: 14, fontWeight: '600' },
  attachedBox: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 56, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14 },
  attachedText: { flex: 1, fontSize: 14, fontWeight: '600' },
  signBox: { height: 100, borderWidth: 2, borderRadius: 12, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  signBoxText: { fontSize: 16, fontWeight: '600' },
  signedBox: { height: 60, borderWidth: 2, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  signedText: { fontSize: 15, fontWeight: '600', color: '#10b981' },
  clearBtn: { borderWidth: 1, borderRadius: 10, padding: 10, alignItems: 'center', marginTop: 8 },
  submitBtn: { backgroundColor: colors.yellow, borderRadius: 14, height: 56, alignItems: 'center', justifyContent: 'center', margin: 16 },
  submitBtnText: { color: colors.black, fontSize: 16, fontWeight: '700' },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.yellow, borderRadius: 14, height: 54 },
});