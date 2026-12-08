import { useState, useEffect } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, TextInput,
  useColorScheme, ActivityIndicator, Platform, Image, KeyboardAvoidingView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, Camera, Image as ImageIcon, X, PenLine, CheckCircle } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import RequirePermission from '../../../../components/RequirePermission';
import SignatureModal from '../../../../components/SignatureModal';
import DatePickerField from '../../../../components/DatepickerField';
import TimePickerField from '../../../../components/TimePickerField';
import { supabase } from '../../../../lib/supabase';
import { notify } from '../../../../lib/notify';
import { uploadSignatureDataUrl } from '../../../../lib/signatureImage';
import { calcHours, fmtHours } from '../../../../lib/callouts';
import { OT_CATEGORY, OtData, OtKind, OtVehicle, KIND_LABEL, buildFormData } from '../../../../lib/overtimeForm';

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
function Label({ theme, children }: { theme: UiTheme; children: string }) {
  return <Text style={[styles.label, { color: theme.subtext }]}>{children}</Text>;
}
function Field({ theme, label, value, onChange, placeholder, keyboard }: any) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Label theme={theme}>{label}</Label>
      <TextInput
        style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
        value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={theme.muted} keyboardType={keyboard}
      />
    </View>
  );
}
function Card({ theme, title, children }: { theme: UiTheme; title: string; children: React.ReactNode }) {
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text style={[styles.cardTitle, { color: theme.text }]}>{title}</Text>
      {children}
    </View>
  );
}

function OvertimeNew() {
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

    // Pre-fill name from the profile (still editable)
    const { data: p } = await supabase.from('profiles').select('full_name').eq('id', uid).single();
    const parts = (p?.full_name ?? '').trim().split(/\s+/).filter(Boolean);
    if (parts.length) {
      setFirstName(parts[0]);
      setSurname(parts.length > 1 ? parts[parts.length - 1] : '');
    }
    setLoading(false);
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
      const fileName = `overtime_slip_${userId}_${Date.now()}.${ext}`;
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
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { notify('Permission needed', 'Please allow camera access to take a photo of the slip.'); return; }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
    if (!r.canceled && r.assets[0]) uploadSlip(r.assets[0].uri, r.assets[0].mimeType);
  }
  async function pickSlipFromGallery() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 });
    if (!r.canceled && r.assets[0]) uploadSlip(r.assets[0].uri, r.assets[0].mimeType);
  }

  async function onSigned(dataUrl: string) {
    const url = await uploadSignatureDataUrl(dataUrl, `overtime_sig_${userId}_${Date.now()}`);
    if (!url) { notify('Error', 'Could not save the signature. Please try again.'); return; }
    setSignatureUrl(url);
    setShowSign(false);
  }

  const picked = kind ? times[kind] : null;
  const hours = picked ? calcHours(picked.start, picked.end) : null;

  async function submit() {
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

    const { data: submission, error } = await supabase
      .from('form_submissions')
      .insert({
        template_id: templateId,
        employee_id: uid,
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
    const { data: chain } = await supabase
      .from('approval_chains').select('approver_id, approval_order')
      .eq('employee_id', uid).eq('template_id', templateId).order('approval_order');

    let warning = '';
    if (chain && chain.length > 0) {
      const { error: apErr } = await supabase.from('form_approvals').insert(
        chain.map((c: any) => ({ submission_id: submission.id, approver_id: c.approver_id, approval_order: c.approval_order, status: 'pending' })),
      );
      if (apErr) warning = 'Your form was submitted, but the approval could not be started. Please contact HR.';
    } else {
      warning = 'Your form was saved, but no approver has been set up for you yet. Please contact HR so it can be approved.';
    }

    setSubmitting(false);
    notify(warning ? 'Submitted' : 'Submitted', warning || 'Your overtime form was sent for approval.', () => router.back());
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

  const input = [styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
          <TouchableOpacity onPress={() => router.back()} style={{ width: 40 }}><ArrowLeft color={colors.yellow} size={24} /></TouchableOpacity>
          <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>Overtime Form</Text>
          <View style={{ width: 40 }} />
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Text style={{ color: theme.subtext, fontSize: 13, lineHeight: 19 }}>
            For a private callout you arranged directly with the company. It is sent for approval once you submit.
          </Text>

          <Card theme={theme} title="Job details">
            <Field theme={theme} label="CLIENT NAME *" value={clientName} onChange={setClientName} />
            <View style={{ marginBottom: 14 }}>
              <Label theme={theme}>DATE *</Label>
              <DatePickerField value={date} onChange={setDate} isDark={isDark} theme={theme} />
            </View>
            <Field theme={theme} label="SITE NAME *" value={siteName} onChange={setSiteName} />
            <Field theme={theme} label="REQUESTER *" value={requester} onChange={setRequester} />
            <Field theme={theme} label="TECHNICIAN FIRST NAME *" value={firstName} onChange={setFirstName} />
            <Field theme={theme} label="TECHNICIAN SURNAME *" value={surname} onChange={setSurname} />
            <Field theme={theme} label="CLOCK CARD NUMBER *" value={clockCard} onChange={setClockCard} />
            <Field theme={theme} label="TAM JOB NUMBER *" value={tam} onChange={setTam} />
            <Field theme={theme} label="CLIENT REFERENCE NUMBER *" value={clientRef} onChange={setClientRef} />
            <Field theme={theme} label="TURNKEY INVOICE NUMBER *" value={invoice} onChange={setInvoice} />

            <Label theme={theme}>CALLOUT? *</Label>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {([[true, 'Yes'], [false, 'No']] as [boolean, string][]).map(([val, l]) => {
                const on = isCallout === val;
                return (
                  <TouchableOpacity key={l} onPress={() => setIsCallout(val)}
                    style={[styles.toggle, { borderColor: on ? colors.yellow : theme.border, backgroundColor: on ? `${colors.yellow}20` : theme.input }]}>
                    <Text style={{ color: on ? colors.yellow : theme.text, fontWeight: '800', fontSize: 15 }}>{l}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </Card>

          <Card theme={theme} title="Vehicles tested">
            <Label theme={theme}>HOW MANY VEHICLES? *</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {Array.from({ length: 20 }, (_, i) => i + 1).map(n => {
                const on = vehicleCount === n;
                return (
                  <TouchableOpacity key={n} onPress={() => chooseVehicleCount(n)}
                    style={[styles.numChip, { borderColor: on ? colors.yellow : theme.border, backgroundColor: on ? colors.yellow : theme.input }]}>
                    <Text style={{ color: on ? colors.black : theme.text, fontWeight: '800' }}>{n}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {vehicles.map((v, i) => (
              <View key={i} style={{ marginTop: 16 }}>
                <Label theme={theme}>{`VEHICLE ${i + 1}: TMM / VEHICLE NUMBER *`}</Label>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <TextInput
                    style={[...input, { flex: 1 }]} value={v.number}
                    onChangeText={t => setVehicle(i, { number: t })}
                    placeholder="e.g. TMM 123" placeholderTextColor={theme.muted} autoCapitalize="characters"
                  />
                  {(['pass', 'fail'] as const).map(r => {
                    const on = v.result === r;
                    const c = r === 'pass' ? OK : BAD;
                    return (
                      <TouchableOpacity key={r} onPress={() => setVehicle(i, { result: r })}
                        style={[styles.pf, { borderColor: on ? c : theme.border, backgroundColor: on ? c : theme.input }]}>
                        <Text style={{ color: on ? colors.white : theme.text, fontWeight: '800', fontSize: 13 }}>{r === 'pass' ? 'Pass' : 'Fail'}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
          </Card>

          <Card theme={theme} title="Overtime hours">
            <Label theme={theme}>CHOOSE ONE *</Label>
            {(['normal', 'saturday', 'sunday'] as OtKind[]).map(k => {
              const on = kind === k;
              const t = times[k];
              const h = calcHours(t.start, t.end);
              return (
                <View key={k} style={[styles.kindBox, { borderColor: on ? colors.yellow : theme.border, backgroundColor: on ? `${colors.yellow}10` : theme.input }]}>
                  <TouchableOpacity onPress={() => setKind(k)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} activeOpacity={0.8}>
                    <View style={[styles.radio, { borderColor: on ? colors.yellow : theme.muted }]}>
                      {on && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.yellow }} />}
                    </View>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>{KIND_LABEL[k]}</Text>
                  </TouchableOpacity>
                  {on && (
                    <View style={{ marginTop: 14 }}>
                      <Label theme={theme}>START TIME *</Label>
                      <TimePickerField value={t.start} onChange={(v: string) => setTime(k, 'start', v)} isDark={isDark} theme={theme} />
                      <View style={{ height: 12 }} />
                      <Label theme={theme}>END TIME *</Label>
                      <TimePickerField value={t.end} onChange={(v: string) => setTime(k, 'end', v)} isDark={isDark} theme={theme} />
                      {!!t.start && !!t.end && (
                        <Text style={{ color: h && h > 0 ? OK : BAD, fontWeight: '800', marginTop: 10 }}>
                          {h && h > 0 ? `${fmtHours(h)} of ${KIND_LABEL[k].toLowerCase()}` : 'End time must be after start time'}
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </Card>

          <Card theme={theme} title="Slip photo *">
            <Text style={{ color: theme.subtext, fontSize: 13, marginBottom: 12 }}>A photo of the slip is compulsory. Take a photo or choose one from your gallery.</Text>
            {slip ? (
              <View>
                <Image source={{ uri: slip.url }} style={[styles.slip, { borderColor: theme.border }]} resizeMode="contain" />
                <TouchableOpacity onPress={() => setSlip(null)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, alignSelf: 'flex-start' }}>
                  <X color={BAD} size={16} /><Text style={{ color: BAD, fontWeight: '700' }}>Remove and choose again</Text>
                </TouchableOpacity>
              </View>
            ) : uploadingSlip ? (
              <ActivityIndicator color={colors.yellow} style={{ marginVertical: 20 }} />
            ) : (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {Platform.OS !== 'web' && (
                  <TouchableOpacity style={[styles.photoBtn, { backgroundColor: colors.yellow, borderColor: colors.yellow }]} onPress={takeSlipPhoto}>
                    <Camera color={colors.black} size={20} /><Text style={{ color: colors.black, fontWeight: '800' }}>Take photo</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={[styles.photoBtn, { backgroundColor: theme.input, borderColor: theme.border }]} onPress={pickSlipFromGallery}>
                  <ImageIcon color={theme.text} size={20} /><Text style={{ color: theme.text, fontWeight: '800' }}>{Platform.OS === 'web' ? 'Choose photo' : 'From gallery'}</Text>
                </TouchableOpacity>
              </View>
            )}
          </Card>

          <Card theme={theme} title="Signature *">
            {signatureUrl ? (
              <View>
                <Image source={{ uri: signatureUrl }} style={[styles.sig, { borderColor: theme.border }]} resizeMode="contain" />
                <TouchableOpacity onPress={() => setShowSign(true)} style={{ marginTop: 10 }}>
                  <Text style={{ color: colors.yellow, fontWeight: '700' }}>Sign again</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity style={[styles.photoBtn, { backgroundColor: theme.input, borderColor: theme.border, flex: 0, paddingHorizontal: 20 }]} onPress={() => setShowSign(true)}>
                <PenLine color={theme.text} size={20} /><Text style={{ color: theme.text, fontWeight: '800' }}>Tap to sign</Text>
              </TouchableOpacity>
            )}
          </Card>

          <TouchableOpacity style={[styles.primary, submitting && { opacity: 0.6 }]} onPress={submit} disabled={submitting || uploadingSlip}>
            {submitting ? <ActivityIndicator color={colors.black} /> : (
              <><CheckCircle color={colors.black} size={20} /><Text style={{ color: colors.black, fontWeight: '800', fontSize: 16 }}>Submit for approval</Text></>
            )}
          </TouchableOpacity>
        </ScrollView>

        <SignatureModal visible={showSign} onCancel={() => setShowSign(false)} onSigned={onSigned} theme={theme as any} />
      </View>
    </KeyboardAvoidingView>
  );
}

export default function Page() {
  return (
    <RequirePermission permission="view_callouts_tech" name="Overtime Form">
      <OvertimeNew />
    </RequirePermission>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1 },
  body: { padding: 16, gap: 14, paddingBottom: 60, width: '100%', maxWidth: 700, alignSelf: 'center' },
  card: { borderWidth: 1, borderRadius: 16, padding: 16 },
  cardTitle: { fontSize: 17, fontWeight: '800', marginBottom: 14 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 6, letterSpacing: 0.4 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, minHeight: 48 },
  toggle: { flex: 1, borderWidth: 1, borderRadius: 12, height: 48, alignItems: 'center', justifyContent: 'center' },
  numChip: { width: 46, height: 42, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  pf: { width: 62, height: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  kindBox: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 10 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  photoBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 12, height: 52 },
  slip: { width: '100%', height: 220, borderRadius: 10, borderWidth: 1, backgroundColor: '#fff' },
  sig: { width: 220, height: 90, borderRadius: 8, borderWidth: 1, backgroundColor: '#fff' },
  primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.yellow, borderRadius: 14, height: 54 },
});
