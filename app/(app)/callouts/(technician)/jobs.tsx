import { useState, useCallback, useRef } from 'react';
import RequirePermission from '../../../../components/RequirePermission';
import {
  View, Text, ScrollView, TouchableOpacity,
  StyleSheet, useColorScheme, RefreshControl,
  ActivityIndicator, Linking, Platform,
  Modal,TextInput, Image
} from 'react-native';
import { Navigation, CheckCircle, Clock, ChevronDown, MapPin, Calendar, Check } from 'lucide-react-native';
import { supabase } from '../../../../lib/supabase';
import { showMessage } from '../../../../lib/dialog';
import { formatTime as trimSeconds } from '../../../../lib/formatTime';
import { useFocusEffect } from '@react-navigation/native';
import SignatureModal from '../../../../components/SignatureModal';
import { uploadSignatureDataUrl } from '../../../../lib/signatureImage';
import TimePickerField from '../../../../components/TimePickerField';
import { calcHours, crossesMidnight, fmtHours, fmtHM } from '../../../../lib/callouts';
import * as ImagePicker from 'expo-image-picker';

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
};

// 'HH:MM' for right now (the shared TimePickerField works with these strings)
function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function TechnicianJobs() {
  const isDark = useColorScheme() === 'dark';
  const [callouts, setCallouts] = useState<Callout[]>([]);
  const [myCallouts, setMyCallouts] = useState<Callout[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [acceptTarget, setAcceptTarget] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [releaseTarget, setReleaseTarget] = useState<Callout | null>(null);
  const [releaseReason, setReleaseReason] = useState('');
  const [releasing, setReleasing] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [completionModal, setCompletionModal] = useState(false);
  const [selectedCallout, setSelectedCallout] = useState<Callout | null>(null);
  const [timeIn, setTimeIn] = useState(nowTime());
  const [timeOut, setTimeOut] = useState(nowTime());
  const [machineCount, setMachineCount] = useState<number | null>(null);
  const [showMachineDropdown, setShowMachineDropdown] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [showSignature, setShowSignature] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [closedOnTam, setClosedOnTam] = useState(false);
const [tamJobNumber, setTamJobNumber] = useState('');
const [slipImage, setSlipImage] = useState<{ uri: string; mimeType?: string } | null>(null);




  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    input: isDark ? colors.gray[800] : colors.gray[50],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
  };

  async function fetchData() {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData.user?.id;
    setUserId(uid ?? null);

    // Only callouts sent to my branch (callouts with no branch picked are still open to everyone)
    const { data: me } = await supabase.from('profiles').select('branch_id').eq('id', uid).single();
    let availableQuery = supabase
      .from('callouts')
      .select('*')
      .eq('status', 'pending')
      .is('assigned_to', null);
    availableQuery = me?.branch_id
      ? availableQuery.or(`branch_ids.eq.{},branch_ids.cs.{${me.branch_id}}`)
      : availableQuery.eq('branch_ids', '{}');
    const { data: available } = await availableQuery.order('date', { ascending: true });

    const { data: mine } = await supabase
      .from('callouts')
      .select('*')
      .eq('assigned_to', uid)
       .not('status', 'in', '(completed,cancelled)')
      .order('date', { ascending: true });

    if (available) setCallouts(available);
    if (mine) setMyCallouts(mine);
    setLoading(false);
    setRefreshing(false);
  }

  useFocusEffect(
    useCallback(() => {
      fetchData();
    }, [])
  );

  function showToast(type: 'success' | 'error', message: string) {
    setToast({ type, message });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }

  // In-app confirm (no browser dialogs, which can be blocked on web)
  function acceptCallout(calloutId: string) {
    setAcceptTarget(calloutId);
  }

  async function confirmAccept() {
    if (!acceptTarget || accepting) return;
    setAccepting(true);
    try {
      const { data, error } = await supabase
        .from('callouts')
        .update({ assigned_to: userId, status: 'accepted' })
        .eq('id', acceptTarget)
        .eq('status', 'pending')
        .is('assigned_to', null)
        .select('id');

      if (error) {
        showToast('error', `Could not accept callout: ${error.message}`);
      } else if (!data || data.length === 0) {
        showToast('error', 'Could not accept callout. It may have already been taken, or your account is not allowed to update it.');
      } else {
        showToast('success', 'Callout accepted. It has been assigned to you.');
      }
    } catch (e: any) {
      showToast('error', `Could not accept callout: ${e?.message ?? 'unknown error'}`);
    } finally {
      setAccepting(false);
      setAcceptTarget(null);
      fetchData();
    }
  }

  // Technician can no longer do an accepted job: it goes back to the open list
  // for everyone in the right branches and the admins are notified.
  // Done in the database (release_callout) so it is atomic and can't be faked.
  async function confirmRelease() {
    if (!releaseTarget || releasing) return;
    setReleasing(true);
    try {
      const { error } = await supabase.rpc('release_callout', {
        p_callout_id: releaseTarget.id,
        p_reason: releaseReason.trim() || null,
      });
      if (error) {
        showToast('error', `Could not release callout: ${error.message}`);
      } else {
        showToast('success', 'Callout released. It is open to other technicians again and the admins have been told.');
      }
    } catch (e: any) {
      showToast('error', `Could not release callout: ${e?.message ?? 'unknown error'}`);
    } finally {
      setReleasing(false);
      setReleaseTarget(null);
      setReleaseReason('');
      fetchData();
    }
  }

 function openCompletionModal(callout: Callout) {
  setSelectedCallout(callout);
  setTimeIn(nowTime());
  setTimeOut(nowTime());
  setMachineCount(null);
  setSignature(null);
  setClosedOnTam(false);
  setTamJobNumber('');
  setSlipImage(null);
  setCompletionModal(true);
}

async function fileToUint8Array(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    const blob = await response.blob();
    const buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  }
  const FileSystem = require('expo-file-system/legacy');
  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}
  async function uploadSignature(dataUrl: string, calloutId: string): Promise<string | null> {
    return uploadSignatureDataUrl(dataUrl, `signature_${calloutId}_${Date.now()}`);
  }
  async function pickSlipImage() {
  // Camera only - technicians must take the photo live, not pick from the gallery.
  // (Web has no camera picker, so it falls back to a file chooser there.)
  if (Platform.OS === 'web') {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) {
      setSlipImage({ uri: result.assets[0].uri, mimeType: result.assets[0].mimeType });
    }
    return;
  }

  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    showMessage('Permission needed', 'Please allow camera access to take a photo of the slip.');
    return;
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    quality: 0.7,
  });

  if (!result.canceled && result.assets[0]) {
    setSlipImage({ uri: result.assets[0].uri, mimeType: result.assets[0].mimeType });
  }
}

async function uploadSlip(uri: string, calloutId: string, mimeType?: string): Promise<string | null> {
  try {
    const arrayBuffer = await fileToUint8Array(uri);
    const ext = mimeType?.split('/')[1] ?? 'jpg';
    const fileName = `slip_${calloutId}_${Date.now()}.${ext}`;

    const { error } = await supabase.storage
      .from('slips')
      .upload(fileName, arrayBuffer, { contentType: mimeType ?? 'image/jpeg' });

    if (error) return null;

    const { data } = supabase.storage.from('slips').getPublicUrl(fileName);
    return data.publicUrl;
  } catch {
    return null;
  }
}

  async function handleComplete() {
  if (!timeIn || !timeOut) {
    showMessage('Missing times', 'Please set both the time in and the time out.');
    return;
  }
  const worked = calcHours(timeIn, timeOut);
  if (!worked || worked <= 0) {
    showMessage('Check your times', 'Time out must be different from time in. If the job ran past midnight that is fine, just set the real time out.');
    return;
  }
  if (!machineCount) {
    showMessage('Missing info', 'Please select the number of machines tested.');
    return;
  }
  if (!signature) {
    showMessage('Missing signature', 'Please provide a signature before completing.');
    return;
  }
  if (!tamJobNumber.trim()) {
    showMessage('Missing TAM job number', 'Please enter the TAM job number.');
    return;
  }
  if (!closedOnTam) {
    showMessage('Confirm TAM closure', 'Please confirm the job was closed on TAM before continuing.');
    return;
  }
  if (!selectedCallout) return;

  setSubmitting(true);

  const signatureUrl = await uploadSignature(signature, selectedCallout.id);
  if (!signatureUrl) {
    setSubmitting(false);
    showMessage('Signature not saved', 'The signature could not be uploaded. Please check your connection and try again.');
    return;
  }

  const slipUrl = slipImage
    ? await uploadSlip(slipImage.uri, selectedCallout.id, slipImage.mimeType)
    : null;
  if (slipImage && !slipUrl) {
    setSubmitting(false);
    showMessage('Slip photo not saved', 'The slip photo could not be uploaded. Please try again, or remove the photo.');
    return;
  }

  const { error } = await supabase
    .from('callouts')
    .update({
      status: 'completed',
      time_in: timeIn,
      time_out: timeOut,
      machines_tested: machineCount,
      signature_url: signatureUrl,
      closed_on_tam: closedOnTam,
      tam_job_number: tamJobNumber.trim(),
      slip_url: slipUrl,
    })
    .eq('id', selectedCallout.id);

  setSubmitting(false);

  if (error) {
    showMessage('Error', error.message);
  } else {
    setCompletionModal(false);
    showMessage('Done!', 'Callout marked as completed.');
    fetchData();
  }
}
  function openInMaps(lat: number, lng: number, address: string) {
    const url = Platform.select({
      ios: `maps:${lat},${lng}?q=${address}`,
      android: `geo:${lat},${lng}?q=${address}`,
    });
    if (url) Linking.openURL(url);
  }

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={colors.yellow} size="large" />
      </View>
    );
  }

  return (
    <>
      {toast && (
        <View
          style={[
            styles.toast,
            toast.type === 'success'
              ? { backgroundColor: isDark ? '#064e3b' : '#d1fae5', borderColor: '#10b981' }
              : { backgroundColor: isDark ? '#7f1d1d' : '#fee2e2', borderColor: '#ef4444' },
          ]}
        >
          <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{toast.message}</Text>
        </View>
      )}

      <Modal
        visible={!!acceptTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setAcceptTarget(null)}
      >
        <View style={styles.confirmBackdrop}>
          <View style={[styles.confirmCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.confirmTitle, { color: theme.text }]}>Accept Callout</Text>
            <Text style={[styles.confirmBody, { color: theme.subtext }]}>
              Are you sure you want to accept this callout?
            </Text>
            <View style={styles.confirmRow}>
              <TouchableOpacity
                style={[styles.confirmBtn, { borderWidth: 1, borderColor: theme.border }]}
                onPress={() => setAcceptTarget(null)}
                disabled={accepting}
              >
                <Text style={{ color: theme.text, fontWeight: '600' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { backgroundColor: colors.yellow }, accepting && { opacity: 0.6 }]}
                onPress={confirmAccept}
                disabled={accepting}
              >
                {accepting
                  ? <ActivityIndicator color={colors.black} />
                  : <Text style={{ color: colors.black, fontWeight: '700' }}>Accept</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!releaseTarget}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!releasing) setReleaseTarget(null); }}
      >
        <View style={styles.confirmBackdrop}>
          <View style={[styles.confirmCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.confirmTitle, { color: theme.text }]}>Can't do this callout?</Text>
            <Text style={[styles.confirmBody, { color: theme.subtext, marginBottom: 12 }]}>
              {releaseTarget ? `"${releaseTarget.title}" at ${releaseTarget.site_name} ` : ''}
              will go back to the list for all technicians and the admins will be notified.
            </Text>
            <TextInput
              style={[styles.releaseInput, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text }]}
              placeholder="Reason (optional)"
              placeholderTextColor={theme.subtext}
              value={releaseReason}
              onChangeText={setReleaseReason}
              multiline
              editable={!releasing}
            />
            <View style={styles.confirmRow}>
              <TouchableOpacity
                style={[styles.confirmBtn, { borderWidth: 1, borderColor: theme.border }]}
                onPress={() => { setReleaseTarget(null); setReleaseReason(''); }}
                disabled={releasing}
              >
                <Text style={{ color: theme.text, fontWeight: '600' }}>Keep it</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { backgroundColor: '#ef4444' }, releasing && { opacity: 0.6 }]}
                onPress={confirmRelease}
                disabled={releasing}
              >
                {releasing
                  ? <ActivityIndicator color={colors.white} />
                  : <Text style={{ color: colors.white, fontWeight: '700' }}>Release it</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <ScrollView
        style={[styles.container, { backgroundColor: theme.background }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); fetchData(); }}
            tintColor={colors.yellow}
          />
        }
      >
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.card }]}>
          <Text style={[styles.greeting, { color: theme.subtext }]}>Technician</Text>
          <Text style={[styles.title, { color: isDark ? colors.yellow : '#1e293b' }]}>
            Callouts
          </Text>
        </View>

        {/* My Active Callouts */}
        {myCallouts.length > 0 && (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>My Active Callouts</Text>
            {myCallouts.map((callout) => (
              <View
                key={callout.id}
                style={[styles.calloutCard, {
                  backgroundColor: theme.card,
                  borderColor: theme.border,
                  borderLeftColor: '#3b82f6',
                }]}
              >
                <Text style={[styles.calloutTitle, { color: theme.text }]}>{callout.title}</Text>
                <Text style={[styles.siteName, { color: colors.yellow }]}>{callout.site_name}</Text>

                {callout.description && (
                  <Text style={[styles.description, { color: theme.subtext }]}>
                    {callout.description}
                  </Text>
                )}

                <View style={styles.detailRow}>
                  <MapPin color={theme.subtext} size={14} />
                  <Text style={[styles.detail, { color: theme.subtext }]}>{callout.address}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Calendar color={theme.subtext} size={14} />
                  <Text style={[styles.detail, { color: theme.subtext }]}>{callout.date} at {trimSeconds(callout.time)}</Text>
                </View>

                <View style={styles.actions}>
                  {callout.latitude && callout.longitude && (
                    <TouchableOpacity
                      style={styles.mapsBtn}
                      onPress={() => openInMaps(callout.latitude!, callout.longitude!, callout.address)}
                    >
                      <Navigation color={colors.black} size={14} />
                      <Text style={styles.mapsBtnText}>Navigate</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.completeBtn}
                    onPress={() => openCompletionModal(callout)}
                  >
                    <CheckCircle color={colors.black} size={14} />
                    <Text style={styles.completeBtnText}>Complete Job</Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  style={styles.releaseBtn}
                  onPress={() => { setReleaseReason(''); setReleaseTarget(callout); }}
                >
                  <Text style={styles.releaseBtnText}>Can't do it anymore</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        {/* Available Callouts */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Available Callouts ({callouts.length})
          </Text>

          {callouts.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.emptyText, { color: theme.subtext }]}>No available callouts</Text>
              <Text style={[styles.emptyHint, { color: theme.subtext }]}>Pull down to refresh</Text>
            </View>
          ) : (
            callouts.map((callout) => (
              <View
                key={callout.id}
                style={[styles.calloutCard, {
                  backgroundColor: theme.card,
                  borderColor: theme.border,
                  borderLeftColor: colors.yellow,
                }]}
              >
                <Text style={[styles.calloutTitle, { color: theme.text }]}>{callout.title}</Text>
                <Text style={[styles.siteName, { color: colors.yellow }]}>{callout.site_name}</Text>

                {callout.description && (
                  <Text style={[styles.description, { color: theme.subtext }]}>
                    {callout.description}
                  </Text>
                )}

                <View style={styles.detailRow}>
                  <MapPin color={theme.subtext} size={14} />
                  <Text style={[styles.detail, { color: theme.subtext }]}>{callout.address}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Calendar color={theme.subtext} size={14} />
                  <Text style={[styles.detail, { color: theme.subtext }]}>{callout.date} at {trimSeconds(callout.time)}</Text>
                </View>

                <TouchableOpacity
                  style={styles.acceptBtn}
                  onPress={() => acceptCallout(callout.id)}
                >
                  <Text style={styles.acceptBtnText}>Accept Callout</Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {/* Completion Modal */}
      <Modal
        visible={completionModal}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setCompletionModal(false)}
      >
        <ScrollView
          style={[styles.modalContainer, { backgroundColor: theme.background }]}
          contentContainerStyle={styles.modalContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Modal Header */}
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <TouchableOpacity onPress={() => setCompletionModal(false)}>
              <Text style={[styles.cancelText, { color: theme.subtext }]}>Cancel</Text>
            </TouchableOpacity>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Complete Job</Text>
            <View style={{ width: 50 }} />
          </View>

          {/* Job Info */}
          <View style={[styles.jobInfoCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.jobInfoTitle, { color: theme.text }]}>{selectedCallout?.title}</Text>
            <Text style={[styles.jobInfoSite, { color: colors.yellow }]}>{selectedCallout?.site_name}</Text>
          </View>

          {/* Time In / Out */}
          <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.formSectionTitle, { color: theme.text }]}>Job Times</Text>

            <Text style={[styles.fieldLabel, { color: theme.subtext }]}>TIME IN</Text>
            <TimePickerField
              value={timeIn}
              onChange={setTimeIn}
              isDark={isDark}
              theme={{ ...theme, muted: theme.subtext }}
            />

            <Text style={[styles.fieldLabel, { color: theme.subtext, marginTop: 16 }]}>TIME OUT</Text>
            <TimePickerField
              value={timeOut}
              onChange={setTimeOut}
              isDark={isDark}
              theme={{ ...theme, muted: theme.subtext }}
            />

            {/* Hours worked, worked out from time in -> time out */}
            {(() => {
              const hrs = calcHours(timeIn, timeOut);
              const overnight = crossesMidnight(timeIn, timeOut);
              const bad = hrs === null || hrs <= 0;
              return (
                <View style={{
                  marginTop: 16, padding: 14, borderRadius: 12, borderWidth: 1,
                  borderColor: bad ? '#ef4444' : '#10b981',
                  backgroundColor: bad ? '#ef444415' : '#10b98115',
                }}>
                  <Text style={{ color: bad ? '#ef4444' : '#10b981', fontSize: 18, fontWeight: '800' }}>
                    {bad ? 'Time out must be after time in' : `${fmtHours(hrs)}  (${fmtHM(hrs)})`}
                  </Text>
                  {!bad && (
                    <Text style={{ color: theme.subtext, fontSize: 12, marginTop: 2 }}>
                      Hours worked{overnight ? ' · job ran past midnight' : ''}. Your admin confirms these when approving.
                    </Text>
                  )}
                </View>
              );
            })()}
          </View>

          {/* Machines Tested */}
          <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.formSectionTitle, { color: theme.text }]}>Machines Tested</Text>

            <TouchableOpacity
              style={[styles.pickerBtn, { backgroundColor: theme.input, borderColor: theme.border }]}
              onPress={() => setShowMachineDropdown(!showMachineDropdown)}
            >
              <Text style={[styles.pickerBtnText, { color: machineCount ? theme.text : theme.subtext }]}>
                {machineCount ? `${machineCount} machine${machineCount > 1 ? 's' : ''}` : 'Select number of machines'}
              </Text>
              <ChevronDown color={theme.subtext} size={18} />
            </TouchableOpacity>

            {showMachineDropdown && (
              <View style={[styles.dropdown, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <ScrollView style={{ maxHeight: 200 }} nestedScrollEnabled>
                  {Array.from({ length: 20 }, (_, i) => i + 1).map((num) => (
                    <TouchableOpacity
                      key={num}
                      style={[
                        styles.dropdownItem,
                        { borderBottomColor: theme.border },
                        machineCount === num && { backgroundColor: `${colors.yellow}20` },
                      ]}
                      onPress={() => {
                        setMachineCount(num);
                        setShowMachineDropdown(false);
                      }}
                    >
                      <Text style={[
                        styles.dropdownText,
                        { color: machineCount === num ? colors.yellow : theme.text }
                      ]}>
                        {num} machine{num > 1 ? 's' : ''}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}
          </View>

          {/* TAM Job Closure */}
<View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
  <Text style={[styles.formSectionTitle, { color: theme.text }]}>TAM Job Closure</Text>

  <Text style={[styles.fieldLabel, { color: theme.subtext }]}>TAM JOB NUMBER *</Text>
  <TextInput
    style={[styles.input, { backgroundColor: theme.input, borderColor: theme.border, color: theme.text, marginBottom: 16 }]}
    placeholder="e.g. TAM-12345"
    placeholderTextColor={theme.subtext}
    value={tamJobNumber}
    onChangeText={setTamJobNumber}
  />

  <TouchableOpacity
    style={[
      styles.tamCheckRow,
      { borderColor: closedOnTam ? '#10b981' : theme.border, backgroundColor: closedOnTam ? '#10b98115' : theme.input },
    ]}
    onPress={() => setClosedOnTam(!closedOnTam)}
  >
    <View style={[styles.tamCheckbox, { borderColor: closedOnTam ? '#10b981' : theme.subtext, backgroundColor: closedOnTam ? '#10b981' : 'transparent' }]}>
      {closedOnTam && <CheckCircle color={colors.white} size={16} />}
    </View>
    <Text style={[styles.tamCheckLabel, { color: closedOnTam ? '#10b981' : theme.text }]}>
      I confirm this job was closed on TAM
    </Text>
  </TouchableOpacity>
</View>

{/* Slip Photo (optional) */}
<View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
  <Text style={[styles.formSectionTitle, { color: theme.text }]}>Slip Photo (Optional)</Text>

  {slipImage ? (
    <View>
      <Image source={{ uri: slipImage.uri }} style={styles.slipPreview} resizeMode="cover" />
      <TouchableOpacity
        style={[styles.clearSignatureBtn, { borderColor: theme.border }]}
        onPress={() => setSlipImage(null)}
      >
        <Text style={[styles.clearSignatureText, { color: theme.subtext }]}>Remove photo</Text>
      </TouchableOpacity>
    </View>
  ) : (
    <TouchableOpacity
      style={[styles.signatureBox, { borderColor: colors.yellow }]}
      onPress={pickSlipImage}
    >
      <Text style={[styles.signaturePrompt, { color: colors.yellow }]}>
        Tap to take a photo of the slip
      </Text>
    </TouchableOpacity>
  )}
</View>

          {/* Signature */}
          <View style={[styles.formCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.formSectionTitle, { color: theme.text }]}>Signature</Text>
            <Text style={[styles.fieldLabel, { color: theme.subtext }]}>
              Sign to confirm job completion
            </Text>

            {signature ? (
              <View>
                <View style={[styles.signaturePreview, { borderColor: '#10b981' }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Check color="#10b981" size={18} />
                    <Text style={styles.signedText}>Signature captured</Text>
                  </View>
                </View>
                <TouchableOpacity
                  style={[styles.clearSignatureBtn, { borderColor: theme.border }]}
                  onPress={() => setSignature(null)}
                >
                  <Text style={[styles.clearSignatureText, { color: theme.subtext }]}>Clear & redo</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.signatureBox, { borderColor: colors.yellow }]}
                onPress={() => setShowSignature(true)}
              >
                <Text style={[styles.signaturePrompt, { color: colors.yellow }]}>
                  Tap to sign
                </Text>
              </TouchableOpacity>
            )}
          </View>

         {/* Submit */}
<View style={{ position: 'relative' }}>
  <TouchableOpacity
    style={[styles.submitBtn, (submitting || !closedOnTam) && { opacity: 0.6 }]}
    onPress={handleComplete}
    disabled={submitting || !closedOnTam}
  >
    {submitting
      ? <ActivityIndicator color={colors.black} />
      : <Text style={styles.submitBtnText}>Mark as Complete</Text>
    }
  </TouchableOpacity>
  {!closedOnTam && (
    <View style={styles.submitBlurOverlay} pointerEvents="none">
      <Text style={styles.submitBlurText}>Confirm TAM closure above to continue</Text>
    </View>
  )}
</View>
  </ScrollView>
        <SignatureModal
          visible={showSignature}
          onCancel={() => setShowSignature(false)}
          theme={{ background: theme.background, text: theme.text, subtext: theme.subtext, border: theme.border }}
          onSigned={(sig) => {
            setSignature(sig);
            setShowSignature(false);
          }}
        />
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    padding: 24,
    paddingTop: 60,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  greeting: { fontSize: 14 },
  title: { fontSize: 28, fontWeight: 'bold' },
  section: { padding: 16 },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  calloutCard: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderLeftWidth: 4,
    marginBottom: 12,
  },
  calloutTitle: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  siteName: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  description: { fontSize: 14, marginBottom: 8, lineHeight: 20 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  detail: { fontSize: 13, flexShrink: 1 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  mapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.gray[400],
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    gap: 6,
  },
  mapsBtnText: { color: colors.black, fontWeight: '600', fontSize: 13 },
  completeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10b981',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    gap: 6,
    flex: 1,
    justifyContent: 'center',
  },
  completeBtnText: { color: colors.black, fontWeight: '600', fontSize: 13 },
  acceptBtn: {
    backgroundColor: colors.yellow,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  acceptBtnText: { color: colors.black, fontWeight: '700', fontSize: 15 },
  releaseBtn: {
    borderWidth: 1, borderColor: '#ef4444', borderRadius: 8,
    paddingVertical: 9, alignItems: 'center', marginTop: 10,
  },
  releaseBtnText: { color: '#ef4444', fontWeight: '700', fontSize: 13 },
  releaseInput: {
    borderWidth: 1, borderRadius: 12, padding: 12, minHeight: 70,
    fontSize: 15, textAlignVertical: 'top', marginBottom: 16,
  },
  emptyCard: {
    padding: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyText: { fontSize: 16, fontWeight: '600', marginBottom: 8 },
  emptyHint: { fontSize: 14 },
  modalContainer: { flex: 1 },
  modalContent: { paddingBottom: 48 },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    paddingTop: 60,
    borderBottomWidth: 1,
  },
  cancelText: { fontSize: 16 },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  jobInfoCard: {
    margin: 16,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  jobInfoTitle: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  jobInfoSite: { fontSize: 14, fontWeight: '600' },
  formCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  formSectionTitle: { fontSize: 16, fontWeight: '700', marginBottom: 16 },
  fieldLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.8, marginBottom: 8 },
  pickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 52,
    gap: 10,
  },
  pickerBtnText: { flex: 1, fontSize: 15 },
  dropdown: {
    borderWidth: 1,
    borderRadius: 12,
    marginTop: 4,
    overflow: 'hidden',
  },
  dropdownItem: {
    padding: 14,
    borderBottomWidth: 1,
  },
  dropdownText: { fontSize: 15 },
  signatureBox: {
    height: 120,
    borderWidth: 2,
    borderRadius: 12,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signaturePrompt: { fontSize: 16, fontWeight: '600' },
  signaturePreview: {
    height: 80,
    borderWidth: 2,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signedText: { fontSize: 16, fontWeight: '600', color: '#10b981' },
  clearSignatureBtn: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    alignItems: 'center',
    marginTop: 8,
  },
  clearSignatureText: { fontSize: 14 },
  submitBtn: {
    backgroundColor: colors.yellow,
    borderRadius: 14,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 16,
    marginTop: 8,
  },
  submitBtnText: { color: colors.black, fontSize: 16, fontWeight: '700' },
  signatureCanvasContainer: { flex: 1 },
  signatureCanvasHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    paddingTop: 60,
    borderBottomWidth: 1,
  },
  signatureHint: {
    textAlign: 'center',
    fontSize: 14,
    padding: 12,
  },
  tamCheckRow: {
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  borderWidth: 1.5,
  borderRadius: 12,
  padding: 14,
},
tamCheckbox: {
  width: 24,
  height: 24,
  borderRadius: 6,
  borderWidth: 2,
  alignItems: 'center',
  justifyContent: 'center',
},
tamCheckLabel: { fontSize: 14, fontWeight: '600', flex: 1 },
slipPreview: {
  width: '100%',
  height: 160,
  borderRadius: 12,
  marginBottom: 8,
},
submitBlurOverlay: {
  position: 'absolute',
  top: 0, left: 0, right: 0, bottom: 0,
  backgroundColor: 'rgba(148,163,184,0.35)',
  borderRadius: 14,
  alignItems: 'center',
  justifyContent: 'center',
},
input: {
  borderWidth: 1,
  borderRadius: 12,
  paddingHorizontal: 14,
  height: 52,
  fontSize: 15,
},
submitBlurText: {
  color: colors.black,
  fontSize: 12,
  fontWeight: '700',
  backgroundColor: colors.white,
  paddingHorizontal: 10,
  paddingVertical: 4,
  borderRadius: 8,
},
  toast: {
    position: 'absolute',
    top: 16,
    left: 16,
    right: 16,
    zIndex: 100,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    maxWidth: 560,
    alignSelf: 'center',
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 20,
    borderWidth: 1,
    padding: 24,
  },
  confirmTitle: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  confirmBody: { fontSize: 15, lineHeight: 22, marginBottom: 20 },
  confirmRow: { flexDirection: 'row', gap: 12 },
  confirmBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// Guarded entry point: the screen only opens while the "Callouts" switch is on for this user.
export default function TechnicianJobsScreen() {
  return (
    <RequirePermission permission="view_callouts_tech" name="Callouts">
      <TechnicianJobs />
    </RequirePermission>
  );
}
