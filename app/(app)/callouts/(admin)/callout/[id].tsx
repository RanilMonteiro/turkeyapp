import { useState, useEffect } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, useColorScheme, ActivityIndicator,
  Linking, Platform, Alert, Image, Modal, TextInput
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ArrowLeft, MapPin, Navigation, Clock, User, Wrench, Edit3, X, Check, ExternalLink } from 'lucide-react-native';
import { supabase } from '../../../../../lib/supabase';
import { formatTime } from '../../../../../lib/formatTime';
import { notify, confirm } from '../../../../../lib/notify';
import { useAccess } from '../../../../../context/AccessContext';
import { calcHours, crossesMidnight, fmtHours, fmtHM, r2 } from '../../../../../lib/callouts';

const colors = {
  yellow: '#fbbf24',
  white: '#ffffff',
  black: '#000000',
  gray: {
    50: '#f8fafc',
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
  description: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  date: string;
  time: string;
  status: string;
  assigned_to: string | null;
  profiles: { full_name: string } | null;
  time_in: string | null;
  time_out: string | null;
  machines_tested: number | null;
  signature_url: string | null;
   invoice_number: string | null;
  closed_on_tam: boolean;
  tam_job_number: string | null;
  slip_url: string | null;
  callout_slip_number: string | null;
  confirmed_hours: number | null;
  approved: boolean | null;
  approved_at: string | null;
  approved_by: string | null;
};

export default function CalloutDetail() {
  const { id } = useLocalSearchParams();
  const { can } = useAccess();
  const canApprove = can('approve_callouts');
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';
  const [callout, setCallout] = useState<Callout | null>(null);
  const [loading, setLoading] = useState(true);

  const [editModal, setEditModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editSiteName, setEditSiteName] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [invoiceModal, setInvoiceModal] = useState(false);
  const [viewImage, setViewImage] = useState<{ url: string; label: string } | null>(null);
const [editInvoiceNumber, setEditInvoiceNumber] = useState('');
const [savingInvoice, setSavingInvoice] = useState(false);
  const [approveModal, setApproveModal] = useState(false);
  const [apHours, setApHours] = useState('');
  const [apInvoice, setApInvoice] = useState('');
  const [apSlip, setApSlip] = useState('');
  const [approving, setApproving] = useState(false);
  const [approverName, setApproverName] = useState<string | null>(null);
  const [releases, setReleases] = useState<{ id: string; reason: string | null; released_at: string; tech: string | null }[]>([]);

  const theme = {
    background: isDark ? colors.black : '#f8fafc',
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    input: isDark ? colors.gray[800] : colors.gray[50],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    muted: isDark ? colors.gray[500] : colors.gray[400],
  };

  useEffect(() => {
    fetchCallout();
  }, [id]);

  async function fetchCallout() {
    const { data } = await supabase
      .from('callouts')
      .select('*, profiles:assigned_to(full_name)')
      .eq('id', id)
      .single();

    if (data) {
      setCallout(data);
      // Who handed this job back, and why (admin/HR/superuser can read this log)
      const { data: rel } = await supabase
        .from('callout_releases')
        .select('id, reason, released_at, tech:technician_id(full_name)')
        .eq('callout_id', data.id)
        .order('released_at', { ascending: false });
      setReleases(((rel as any[]) ?? []).map(r => ({ id: r.id, reason: r.reason, released_at: r.released_at, tech: r.tech?.full_name ?? null })));
      if (data.approved_by) {
        const { data: who } = await supabase.from('profiles').select('full_name').eq('id', data.approved_by).maybeSingle();
        setApproverName(who?.full_name ?? null);
      } else {
        setApproverName(null);
      }
    }
    setLoading(false);
  }

  // ── Approval: admin confirms hours, invoice no. and callout slip no. ──
  function openApproveModal() {
    if (!callout) return;
    const calc = calcHours(callout.time_in, callout.time_out);
    setApHours(String(callout.confirmed_hours ?? calc ?? ''));
    setApInvoice(callout.invoice_number ?? '');
    setApSlip(callout.callout_slip_number ?? '');
    setApproveModal(true);
  }

  async function handleApprove() {
    const hrs = parseFloat(apHours.replace(',', '.'));
    if (!hrs || hrs <= 0 || hrs > 48) { notify('Confirm the hours', 'Enter the confirmed hours, for example 3.5'); return; }
    if (!apInvoice.trim()) { notify('Invoice number needed', 'Please enter the invoice number.'); return; }
    if (!apSlip.trim()) { notify('Callout slip number needed', 'Please enter the callout slip number.'); return; }

    setApproving(true);
    const { data: u } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('callouts')
      .update({
        approved: true,
        approved_at: new Date().toISOString(),
        approved_by: u.user?.id ?? null,
        confirmed_hours: r2(hrs),
        invoice_number: apInvoice.trim(),
        callout_slip_number: apSlip.trim(),
      })
      .eq('id', id)
      .select('id');
    setApproving(false);

    if (error) { notify('Could not approve', error.message); return; }
    if (!data || data.length === 0) {
      notify('Could not approve', 'Nothing was updated. Your account may not be allowed to approve callouts.');
      return;
    }
    setApproveModal(false);
    fetchCallout();
  }

  function reopenApproval() {
    confirm('Reopen callout', 'Remove the approval? Its hours will stop counting in the overtime report until it is approved again.', async () => {
      const { error } = await supabase
        .from('callouts')
        .update({ approved: false, approved_at: null, approved_by: null })
        .eq('id', id);
      if (error) notify('Error', error.message); else fetchCallout();
    });
  }

  function openEditModal() {
    if (!callout) return;
    setEditTitle(callout.title);
    setEditDescription(callout.description ?? '');
    setEditSiteName(callout.site_name);
    setEditAddress(callout.address);
    setEditDate(callout.date);
    setEditTime(formatTime(callout.time));
    setEditModal(true);
  }

function openInvoiceModal() {
  setEditInvoiceNumber(callout?.invoice_number ?? '');
  setInvoiceModal(true);
}

async function handleSaveInvoice() {
  setSavingInvoice(true);

  const { error } = await supabase
    .from('callouts')
    .update({ invoice_number: editInvoiceNumber.trim() || null })
    .eq('id', id);

  setSavingInvoice(false);

  if (error) {
    notify('Error', error.message);
    return;
  }

  setInvoiceModal(false);
  fetchCallout();
}

  async function handleSaveEdit() {
    if (!editTitle.trim() || !editSiteName.trim() || !editAddress.trim() || !editDate.trim() || !editTime.trim()) {
      notify('Missing fields', 'Please fill in all required fields.');
      return;
    }

    setSaving(true);

    const { error } = await supabase
      .from('callouts')
      .update({
        title: editTitle.trim(),
        description: editDescription.trim() || null,
        site_name: editSiteName.trim(),
        address: editAddress.trim(),
        date: editDate.trim(),
        time: editTime.trim(),
      })
      .eq('id', id);

    setSaving(false);

    if (error) {
      notify('Error', error.message);
      return;
    }

    setEditModal(false);
    fetchCallout();
  }

 function cancelCallout() {
  const message = 'Are you sure you want to cancel this callout? It will no longer be active or available to accept.';

  const performCancel = async () => {
    const { error } = await supabase
      .from('callouts')
      .update({ status: 'cancelled' })
      .eq('id', id);

    if (error) {
      if (Platform.OS === 'web') {
        window.alert(`Error: ${error.message}`);
      } else {
        notify('Error', error.message);
      }
    } else {
      fetchCallout();
    }
  };

  if (Platform.OS === 'web') {
    const confirmed = window.confirm(message);
    if (confirmed) performCancel();
  } else {
    Alert.alert(
      'Cancel Callout',
      message,
      [
        { text: 'No, keep it', style: 'cancel' },
        { text: 'Yes, cancel it', style: 'destructive', onPress: performCancel },
      ]
    );
  }
}

async function deleteCallout() {
  const message = 'Are you sure you want to delete this callout? This cannot be undone.';

  const performDelete = async () => {
    // .select() returns the rows that were actually deleted. Supabase reports
    // success even when row level security blocks the delete (0 rows), which
    // is why the callout used to stay.
    const { data, error } = await supabase
      .from('callouts')
      .delete()
      .eq('id', id)
      .select('id');

    if (error) {
      notify('Could not delete', error.message);
      return;
    }
    if (!data || data.length === 0) {
      notify(
        'Could not delete',
        'Nothing was deleted. Your account is probably not allowed to delete callouts (check the delete policy in Supabase).'
      );
      return;
    }
    router.replace('/(app)/callouts/(admin)/dashboard' as any);
  };

  if (Platform.OS === 'web') {
    const confirmed = window.confirm(message);
    if (confirmed) await performDelete();
  } else {
    Alert.alert(
      'Delete Callout',
      message,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: performDelete },
      ]
    );
  }
}
  function openInMaps() {
    if (!callout?.latitude || !callout?.longitude) return;
    const url = Platform.select({
      ios: `maps:${callout.latitude},${callout.longitude}?q=${callout.address}`,
      android: `geo:${callout.latitude},${callout.longitude}?q=${callout.address}`,
    });
    if (url) Linking.openURL(url);
  }

  function getStatusColor(status: string) {
    switch (status) {
      case 'pending': return '#f59e0b';
      case 'accepted': return '#3b82f6';
      case 'completed': return '#10b981';
      case 'cancelled': return '#ef4444';
      default: return colors.gray[400];
    }
  }

  function getStatusBg(status: string) {
    if (isDark) {
      switch (status) {
        case 'pending': return '#78350f';
        case 'accepted': return '#1e3a5f';
        case 'completed': return '#064e3b';
        case 'cancelled': return '#3b1a1a';
        default: return colors.gray[800];
      }
    } else {
      switch (status) {
        case 'pending': return '#fef3c7';
        case 'accepted': return '#dbeafe';
        case 'completed': return '#d1fae5';
        case 'cancelled': return '#fee2e2';
        default: return colors.gray[200];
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

  if (!callout) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.background }]}>
        <Text style={{ color: theme.subtext }}>Callout not found</Text>
      </View>
    );
  }

  const canEditOrCancel = callout.status === 'pending' || callout.status === 'accepted';

  return (
    <ScrollView style={[styles.container, { backgroundColor: theme.background }]}>
      {/* Header */}
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity onPress={() => router.back()}>
          <ArrowLeft color={colors.yellow} size={24} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.text }]}>Callout Details</Text>
        {canEditOrCancel ? (
          <TouchableOpacity onPress={openEditModal}>
            <Edit3 color={colors.yellow} size={22} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 24 }} />
        )}
      </View>

      <View style={styles.content}>

        {/* Title + Status */}
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, { color: theme.text }]} numberOfLines={2}>
              {callout.title}
            </Text>
            <View style={[styles.statusBadge, { backgroundColor: getStatusBg(callout.status) }]}>
              <Text style={[styles.statusText, { color: getStatusColor(callout.status) }]}>
                {callout.status}
              </Text>
            </View>
          </View>
          <Text style={[styles.siteName, { color: colors.yellow }]}>
            {callout.site_name}
          </Text>
          {callout.description && (
            <Text style={[styles.description, { color: theme.subtext }]}>
              {callout.description}
            </Text>
          )}
        </View>

        {/* Job Details */}
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Details</Text>

          <View style={styles.detailRow}>
            <Clock color={colors.yellow} size={16} />
            <Text style={[styles.detailText, { color: theme.subtext }]}>
              {callout.date} at {formatTime(callout.time)}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <MapPin color={colors.yellow} size={16} />
            <Text style={[styles.detailText, { color: theme.subtext }]}>
              {callout.address}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <User color={colors.yellow} size={16} />
            <Text style={[styles.detailText, { color: theme.subtext }]}>
              {callout.profiles?.full_name ?? 'Unassigned'}
            </Text>
          </View>

          {callout.latitude && callout.longitude && (
            <TouchableOpacity style={styles.mapsButton} onPress={openInMaps}>
              <Navigation color={colors.black} size={16} />
              <Text style={styles.mapsButtonText}>Open in Maps</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Release history */}
        {releases.length > 0 && (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>Released by technicians</Text>
            {releases.map(r => (
              <View key={r.id} style={{ marginBottom: 10 }}>
                <Text style={{ color: '#ef4444', fontWeight: '700' }}>
                  {r.tech ?? 'A technician'} could not do this callout
                </Text>
                <Text style={{ color: theme.subtext, fontSize: 12, marginTop: 2 }}>
                  {new Date(r.released_at).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                </Text>
                {!!r.reason && <Text style={{ color: theme.text, marginTop: 4 }}>"{r.reason}"</Text>}
              </View>
            ))}
          </View>
        )}

        {/* Completion Details */}
        {callout.status === 'completed' && (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>Completion Details</Text>

            {callout.time_in && (
              <View style={styles.detailRow}>
                <Clock color={colors.yellow} size={16} />
                <Text style={[styles.detailText, { color: theme.subtext }]}>
                  Time in: {formatTime(callout.time_in)}
                </Text>
              </View>
            )}

            {callout.time_out && (
              <View style={styles.detailRow}>
                <Clock color={colors.yellow} size={16} />
                <Text style={[styles.detailText, { color: theme.subtext }]}>
                  Time out: {formatTime(callout.time_out)}
                </Text>
              </View>
            )}

            {callout.machines_tested && (
              <View style={styles.detailRow}>
                <Wrench color={colors.yellow} size={16} />
                <Text style={[styles.detailText, { color: theme.subtext }]}>
                  Machines tested: {callout.machines_tested}
                </Text>
              </View>
            )}

            {callout.signature_url && (
              <View style={styles.signatureSection}>
                <Text style={[styles.signatureLabel, { color: theme.subtext }]}>
                  Technician Signature
                </Text>
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setViewImage({ url: callout.signature_url!, label: 'Technician Signature' })}
                >
                  <Image
                    source={{ uri: callout.signature_url }}
                    style={[styles.signatureImage, { borderColor: theme.border }]}
                    resizeMode="contain"
                  />
                  <Text style={[styles.tapHint, { color: theme.subtext }]}>Tap to open</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Approval */}
        {callout.status === 'completed' && (() => {
          const calc = calcHours(callout.time_in, callout.time_out);
          const ok = !!callout.approved;
          return (
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: ok ? '#10b981' : '#f59e0b', borderWidth: 1.5 }]}>
              <View style={styles.titleRow}>
                <Text style={[styles.sectionTitle, { color: theme.text, marginBottom: 0 }]}>Approval</Text>
                <View style={[styles.statusBadge, { backgroundColor: ok ? '#10b98122' : '#f59e0b22' }]}>
                  <Text style={[styles.statusText, { color: ok ? '#10b981' : '#f59e0b' }]}>{ok ? 'approved' : 'awaiting approval'}</Text>
                </View>
              </View>

              <View style={[styles.detailRow, { marginTop: 12 }]}>
                <Clock color={colors.yellow} size={16} />
                <Text style={[styles.detailText, { color: theme.subtext }]}>
                  From time in/out: {calc === null ? 'not captured' : `${fmtHours(calc)} (${fmtHM(calc)})`}
                  {crossesMidnight(callout.time_in, callout.time_out) ? '  · past midnight' : ''}
                </Text>
              </View>

              {ok && (
                <>
                  <Text style={{ color: '#10b981', fontSize: 22, fontWeight: '800', marginVertical: 6 }}>
                    {fmtHours(callout.confirmed_hours)} confirmed
                  </Text>
                  <Text style={[styles.detailText, { color: theme.subtext }]}>Invoice no.: {callout.invoice_number ?? '—'}</Text>
                  <Text style={[styles.detailText, { color: theme.subtext }]}>Callout slip no.: {callout.callout_slip_number ?? '—'}</Text>
                  <Text style={[styles.detailText, { color: theme.muted, marginTop: 6 }]}>
                    Approved{approverName ? ` by ${approverName}` : ''}{callout.approved_at ? ` on ${callout.approved_at.slice(0, 10)}` : ''}
                  </Text>
                </>
              )}

              {canApprove ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <TouchableOpacity style={[styles.approveBtn, { flex: 1 }]} onPress={openApproveModal} activeOpacity={0.85}>
                    <Text style={styles.approveBtnText}>{ok ? 'Edit approval' : 'Review & approve'}</Text>
                  </TouchableOpacity>
                  {ok && (
                    <TouchableOpacity style={[styles.reopenBtn, { borderColor: theme.border }]} onPress={reopenApproval} activeOpacity={0.85}>
                      <Text style={{ color: theme.subtext, fontWeight: '700' }}>Reopen</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ) : !ok ? (
                <Text style={{ color: theme.muted, fontSize: 12, marginTop: 10 }}>
                  An admin with the "Callout approval & overtime" switch on needs to approve this.
                </Text>
              ) : null}
            </View>
          );
        })()}

        {/* Invoice & TAM Info */}
<View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
  <View style={styles.titleRow}>
    <Text style={[styles.sectionTitle, { color: theme.text, marginBottom: 0 }]}>Invoice & TAM</Text>
    <TouchableOpacity onPress={openInvoiceModal}>
      <Edit3 color={colors.yellow} size={18} />
    </TouchableOpacity>
  </View>

  <View style={[styles.detailRow, { marginTop: 12 }]}>
    <Text style={[styles.detailText, { color: theme.subtext }]}>
      Invoice Number: {callout.invoice_number ?? 'Not set'}
    </Text>
  </View>

  {callout.tam_job_number && (
    <View style={styles.detailRow}>
      <Text style={[styles.detailText, { color: theme.subtext }]}>
        TAM Job Number: {callout.tam_job_number}
      </Text>
    </View>
  )}

  <View style={styles.detailRow}>
    {callout.closed_on_tam ? <Check color="#10b981" size={16} /> : <X color="#ef4444" size={16} />}
    <Text style={[styles.detailText, { color: callout.closed_on_tam ? '#10b981' : '#ef4444' }]}>
      {callout.closed_on_tam ? 'Closed on TAM' : 'Not closed on TAM'}
    </Text>
  </View>

  {callout.slip_url && (
    <View style={styles.signatureSection}>
      <Text style={[styles.signatureLabel, { color: theme.subtext }]}>Slip Photo</Text>
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => setViewImage({ url: callout.slip_url!, label: 'Slip Photo' })}
      >
        <Image
          source={{ uri: callout.slip_url }}
          style={[styles.signatureImage, { borderColor: theme.border }]}
          resizeMode="contain"
        />
        <Text style={[styles.tapHint, { color: theme.subtext }]}>Tap to open</Text>
      </TouchableOpacity>
    </View>
  )}
</View>

        {/* Cancel — pending or accepted only */}
        {canEditOrCancel && (
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={cancelCallout}
            activeOpacity={0.85}
          >
            <Text style={styles.cancelButtonText}>Cancel Callout</Text>
          </TouchableOpacity>
        )}

        {/* Delete — only if pending */}
        {callout.status === 'pending' && (
          <TouchableOpacity
            style={styles.deleteButton}
            onPress={deleteCallout}
            activeOpacity={0.85}
          >
            <Text style={styles.deleteButtonText}>Delete Callout</Text>
          </TouchableOpacity>
        )}

      </View>
{/* Full-screen photo viewer */}
<Modal
  visible={!!viewImage}
  animationType="fade"
  transparent
  onRequestClose={() => setViewImage(null)}
>
  <View style={styles.viewerBackdrop}>
    <View style={styles.viewerBar}>
      <Text style={styles.viewerTitle}>{viewImage?.label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
        <TouchableOpacity
          onPress={() => viewImage && Linking.openURL(viewImage.url)}
          style={styles.viewerBtn}
        >
          <ExternalLink color={colors.white} size={20} />
          <Text style={styles.viewerBtnText}>Open full size</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setViewImage(null)} style={styles.viewerBtn}>
          <X color={colors.white} size={26} />
        </TouchableOpacity>
      </View>
    </View>
    {viewImage && (
      <Image source={{ uri: viewImage.url }} style={styles.viewerImage} resizeMode="contain" />
    )}
  </View>
</Modal>

<Modal visible={invoiceModal} animationType="slide" transparent={false} onRequestClose={() => setInvoiceModal(false)}>
  <ScrollView
    style={[styles.modalContainer, { backgroundColor: theme.background }]}
    contentContainerStyle={styles.modalContent}
    keyboardShouldPersistTaps="handled"
  >
    <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
      <TouchableOpacity onPress={() => setInvoiceModal(false)}>
        <X color={theme.muted} size={24} />
      </TouchableOpacity>
      <Text style={[styles.modalTitle, { color: theme.text }]}>Invoice Number</Text>
      <View style={{ width: 24 }} />
    </View>

    <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.subtext }]}>INVOICE NUMBER</Text>
        <TextInput
          style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
          value={editInvoiceNumber}
          onChangeText={setEditInvoiceNumber}
          placeholder="e.g. INV-2026-0142"
          placeholderTextColor={theme.muted}
        />
      </View>
    </View>

    <TouchableOpacity
      style={[styles.saveBtn, savingInvoice && { opacity: 0.6 }]}
      onPress={handleSaveInvoice}
      disabled={savingInvoice}
    >
      {savingInvoice ? <ActivityIndicator color={colors.black} /> : <Text style={styles.saveBtnText}>Save Invoice Number</Text>}
    </TouchableOpacity>
  </ScrollView>
</Modal>
      {/* Approve Modal */}
      <Modal visible={approveModal} animationType="slide" transparent={false} onRequestClose={() => setApproveModal(false)}>
        <ScrollView
          style={[styles.modalContainer, { backgroundColor: theme.background }]}
          contentContainerStyle={styles.modalContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <TouchableOpacity onPress={() => setApproveModal(false)}>
              <X color={theme.muted} size={24} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Approve Callout</Text>
            <View style={{ width: 24 }} />
          </View>

          <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 16 }}>{callout.title}</Text>
            <Text style={{ color: colors.yellow, fontWeight: '600', marginBottom: 4 }}>{callout.site_name}</Text>
            <Text style={{ color: theme.subtext, fontSize: 13 }}>
              {callout.profiles?.full_name ?? 'Unassigned'} · {callout.date} · {formatTime(callout.time_in)} → {formatTime(callout.time_out)}
            </Text>
          </View>

          <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>CONFIRMED HOURS *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={apHours}
                onChangeText={setApHours}
                keyboardType="decimal-pad"
                placeholder="e.g. 3.5"
                placeholderTextColor={theme.muted}
              />
              <Text style={{ color: theme.muted, fontSize: 12, marginTop: 6 }}>
                Worked out from time in/out: {fmtHours(calcHours(callout.time_in, callout.time_out))}. Change it only if the slip says otherwise.
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>INVOICE NUMBER *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={apInvoice}
                onChangeText={setApInvoice}
                placeholder="e.g. INV-2026-0142"
                placeholderTextColor={theme.muted}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>CALLOUT SLIP NUMBER *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={apSlip}
                onChangeText={setApSlip}
                placeholder="Number on the callout slip"
                placeholderTextColor={theme.muted}
              />
            </View>
          </View>

          <TouchableOpacity
            style={[styles.saveBtn, approving && { opacity: 0.6 }]}
            onPress={handleApprove}
            disabled={approving}
          >
            {approving ? <ActivityIndicator color={colors.black} /> : <Text style={styles.saveBtnText}>{callout.approved ? 'Save approval' : 'Approve & save to history'}</Text>}
          </TouchableOpacity>
        </ScrollView>
      </Modal>

      {/* Edit Modal */}
      <Modal visible={editModal} animationType="slide" transparent={false} onRequestClose={() => setEditModal(false)}>
        <ScrollView
          style={[styles.modalContainer, { backgroundColor: theme.background }]}
          contentContainerStyle={styles.modalContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <TouchableOpacity onPress={() => setEditModal(false)}>
              <X color={theme.muted} size={24} />
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Edit Callout</Text>
            <View style={{ width: 24 }} />
          </View>

          <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>TITLE *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={editTitle}
                onChangeText={setEditTitle}
                placeholder="Callout title"
                placeholderTextColor={theme.muted}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>DESCRIPTION</Text>
              <TextInput
                style={[styles.input, styles.textArea, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={editDescription}
                onChangeText={setEditDescription}
                placeholder="Optional description"
                placeholderTextColor={theme.muted}
                multiline
                numberOfLines={3}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>SITE NAME *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={editSiteName}
                onChangeText={setEditSiteName}
                placeholder="Site name"
                placeholderTextColor={theme.muted}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>ADDRESS *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={editAddress}
                onChangeText={setEditAddress}
                placeholder="Address"
                placeholderTextColor={theme.muted}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>DATE * (YYYY-MM-DD)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={editDate}
                onChangeText={setEditDate}
                placeholder="2026-08-15"
                placeholderTextColor={theme.muted}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.subtext }]}>TIME * (HH:MM)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
                value={editTime}
                onChangeText={setEditTime}
                placeholder="14:00"
                placeholderTextColor={theme.muted}
              />
            </View>
          </View>

          <TouchableOpacity
            style={[styles.saveBtn, saving && { opacity: 0.6 }]}
            onPress={handleSaveEdit}
            disabled={saving}
          >
            {saving ? <ActivityIndicator color={colors.black} /> : <Text style={styles.saveBtnText}>Save Changes</Text>}
          </TouchableOpacity>
        </ScrollView>
      </Modal>
    </ScrollView>
    
  );
  
}


const styles = StyleSheet.create({
  approveBtn: { backgroundColor: '#10b981', borderRadius: 12, height: 48, alignItems: 'center', justifyContent: 'center' },
  approveBtnText: { color: colors.black, fontWeight: '800', fontSize: 15 },
  reopenBtn: { borderWidth: 1, borderRadius: 12, height: 48, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 20,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 18, fontWeight: '700' },
  content: { padding: 16, gap: 16 },
  card: {
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
    gap: 12,
  },
  title: { fontSize: 20, fontWeight: '700', flex: 1 },
  siteName: { fontSize: 15, fontWeight: '600', marginBottom: 12 },
  description: { fontSize: 14, lineHeight: 22, marginTop: 4 },
  statusBadge: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20 },
  statusText: { fontSize: 12, fontWeight: '600' },
  sectionTitle: { fontSize: 16, fontWeight: '700', marginBottom: 16 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  detailText: { fontSize: 14, flex: 1 },
  mapsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.yellow,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginTop: 8,
    alignSelf: 'flex-start',
    gap: 8,
  },
  mapsButtonText: { color: colors.black, fontWeight: '600', fontSize: 14 },
  signatureSection: { marginTop: 12 },
  signatureLabel: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.5,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  signatureImage: {
    width: '100%',
    height: 160,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: colors.white,
  },
  tapHint: { fontSize: 12, marginTop: 6, textAlign: 'center' },
  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)' },
  viewerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 50,
    paddingBottom: 12,
  },
  viewerTitle: { color: colors.white, fontSize: 16, fontWeight: '700' },
  viewerBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  viewerBtnText: { color: colors.white, fontSize: 14, fontWeight: '600' },
  viewerImage: { flex: 1, width: '100%' },
  cancelButton: {
    backgroundColor: '#f59e0b',
    borderRadius: 14,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: { color: colors.black, fontSize: 16, fontWeight: '700' },
  deleteButton: {
    backgroundColor: '#ef4444',
    borderRadius: 14,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButtonText: { color: colors.white, fontSize: 16, fontWeight: '700' },
  modalContainer: { flex: 1 },
  modalContent: { paddingBottom: 48 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 20,
    borderBottomWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  formCard: { margin: 16, borderRadius: 20, padding: 20, borderWidth: 1 },
  fieldGroup: { marginBottom: 16 },
  fieldLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  saveBtn: {
    backgroundColor: colors.yellow,
    borderRadius: 14,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    margin: 16,
  },
  saveBtnText: { color: colors.black, fontSize: 16, fontWeight: '700' },
});