import { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, useColorScheme,
  ActivityIndicator, Platform, ScrollView,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, Camera, Image as ImageIcon, Trash2, MapPin, Hash, Briefcase, Phone, Building2, Users } from 'lucide-react-native';
import { supabase } from '../../lib/supabase';
import Avatar from '../../components/Avatar';
import { useAccess } from '../../context/AccessContext';
import { chooseAndUploadAvatar, removeAvatar, AvatarSource } from '../../lib/avatar';
import { notify, confirm } from '../../lib/notify';

const colors = {
  yellow: '#fbbf24',
  white: '#ffffff',
  black: '#000000',
  gray: { 50: '#f8fafc', 200: '#e2e8f0', 400: '#94a3b8', 500: '#64748b', 700: '#334155', 800: '#1e293b', 900: '#0f172a' },
};

type Details = Record<string, any>;
type CustomField = { id: string; field_name: string; field_value: string | null };

// Read-only row: same look as the HR employee profile, nothing here can be edited.
function DetailRow({ icon, label, value, theme, isLast }: any) {
  return (
    <View style={[styles.detailRow, !isLast && { borderBottomWidth: 1, borderBottomColor: theme.border }]}>
      <View style={styles.detailIcon}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.detailLabel, { color: theme.subtext }]}>{label}</Text>
        <Text style={[styles.detailValue, { color: value ? theme.text : theme.subtext }]}>{value || 'Not set'}</Text>
      </View>
    </View>
  );
}

function KinRow({ label, name, relationship, phone, address, theme, isLast }: any) {
  const any = !!(name || relationship || phone || address);
  return (
    <View style={[styles.detailRow, !isLast && { borderBottomWidth: 1, borderBottomColor: theme.border }]}>
      <View style={styles.detailIcon}><Users color={colors.yellow} size={16} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.detailLabel, { color: theme.subtext }]}>{label}</Text>
        {any ? (
          <View style={{ gap: 2 }}>
            <Text style={[styles.detailValue, { color: theme.text }]}>{name || 'No name'}</Text>
            <Text style={[styles.detailValue, { color: theme.subtext }]}>{relationship || 'Relationship not set'}</Text>
            <Text style={[styles.detailValue, { color: phone ? theme.text : theme.subtext }]}>{phone || 'No number'}</Text>
            <Text style={[styles.detailValue, { color: address ? theme.text : theme.subtext }]}>{address || 'No address'}</Text>
          </View>
        ) : (
          <Text style={[styles.detailValue, { color: theme.subtext }]}>Not set</Text>
        )}
      </View>
    </View>
  );
}

export default function MyProfile() {
  const router = useRouter();
  const isDark = useColorScheme() === 'dark';
  const { userId, fullName, role, avatarUrl, homeRoute, refresh } = useAccess();
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState<Details | null>(null);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(true);

  // Load the employee's OWN record (read only). Only ever their own row.
  useEffect(() => {
    if (!userId) return;
    (async () => {
      const [{ data: emp }, { data: cf }] = await Promise.all([
        supabase.from('profiles').select('*, sites!site_id(name), branches!branch_id(name)').eq('id', userId).single(),
        supabase.from('employee_custom_fields').select('id, field_name, field_value').eq('employee_id', userId).order('field_order'),
      ]);
      setDetails(emp ?? null);
      setCustomFields(cf ?? []);
      setDetailsLoading(false);
    })();
  }, [userId]);

  const theme = {
    background: isDark ? colors.black : colors.gray[50],
    card: isDark ? colors.gray[900] : colors.white,
    border: isDark ? colors.gray[700] : colors.gray[200],
    text: isDark ? colors.white : '#1e293b',
    subtext: isDark ? colors.gray[400] : colors.gray[500],
    button: isDark ? colors.gray[800] : colors.gray[50],
  };

  const roleLabel = !role ? '' : role === 'hr' ? 'HR' : role.charAt(0).toUpperCase() + role.slice(1);

  function goBack() {
    if (router.canGoBack()) router.back();
    else if (homeRoute) router.replace(homeRoute as any);
  }

  async function pick(source: AvatarSource) {
    if (!userId || busy) return;
    setBusy(true);
    const result = await chooseAndUploadAvatar(userId, source, avatarUrl);
    if ('error' in result) {
      notify('Could not save picture', result.error);
    } else if ('url' in result) {
      await refresh(); // updates the sidebar / dashboard right away
    }
    setBusy(false);
  }

  function handleRemove() {
    if (!userId || busy) return;
    confirm(
      'Remove picture',
      'Your profile picture will be removed and your initial will show instead.',
      async () => {
        setBusy(true);
        const { error } = await removeAvatar(userId, avatarUrl);
        if (error) notify('Error', error);
        else await refresh();
        setBusy(false);
      },
      'Remove',
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity onPress={goBack}>
          <ArrowLeft color={colors.yellow} size={24} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.text }]}>My Profile</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => pick('library')}
            disabled={busy}
          >
            <Avatar url={avatarUrl} name={fullName} size={120} />
            <View style={styles.cameraBadge}>
              {busy
                ? <ActivityIndicator size="small" color={colors.black} />
                : <Camera size={16} color={colors.black} />}
            </View>
          </TouchableOpacity>

          <Text style={[styles.name, { color: theme.text }]}>{fullName}</Text>
          {!!roleLabel && (
            <View style={styles.rolePill}>
              <Text style={styles.roleText}>{roleLabel}</Text>
            </View>
          )}
          <Text style={[styles.hint, { color: theme.subtext }]}>
            Your profile picture is shown to HR and your team wherever your name appears.
          </Text>
        </View>

        <Text style={[styles.sectionLabel, { color: theme.subtext }]}>MY DETAILS</Text>
        {detailsLoading ? (
          <ActivityIndicator color={colors.yellow} style={{ marginVertical: 20 }} />
        ) : !details ? (
          <Text style={[styles.hint, { color: theme.subtext }]}>Your details could not be loaded.</Text>
        ) : (
          <>
            <Text style={[styles.hint, { color: theme.subtext, marginTop: 0, textAlign: 'left' }]}>
              These details are read only. To change anything, please contact HR.
            </Text>

            <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.infoTitle, { color: theme.text }]}>Work Details</Text>
              <DetailRow icon={<Hash color={colors.yellow} size={16} />} label="EMPLOYEE NUMBER" value={details.employee_number} theme={theme} />
              <DetailRow icon={<Briefcase color={colors.yellow} size={16} />} label="JOB TITLE" value={details.job_title} theme={theme} />
              <DetailRow icon={<Briefcase color={colors.yellow} size={16} />} label="DEPARTMENT" value={details.department} theme={theme} />
              <DetailRow icon={<Building2 color={colors.yellow} size={16} />} label="BRANCH" value={details.branches?.name} theme={theme} />
              <DetailRow icon={<MapPin color={colors.yellow} size={16} />} label="SITE" value={details.sites?.name} theme={theme} />
              <DetailRow icon={<Phone color={colors.yellow} size={16} />} label="PHONE" value={details.phone} theme={theme} />
              <DetailRow icon={<Hash color={colors.yellow} size={16} />} label="ID NUMBER" value={details.id_number} theme={theme} />
              <DetailRow icon={<Briefcase color={colors.yellow} size={16} />} label="DATE JOINED" value={details.date_joined} theme={theme} />
              <DetailRow icon={<Briefcase color={colors.yellow} size={16} />} label="DATE OF BIRTH" value={details.date_of_birth} theme={theme} />
              <KinRow label="NEXT OF KIN" name={details.next_of_kin_name} relationship={details.next_of_kin_relationship}
                phone={details.next_of_kin_phone} address={(details.next_of_kin_address ?? '').trim()} theme={theme} isLast={false} />
              <KinRow label="NEXT OF KIN 2" name={details.next_of_kin_2_name} relationship={details.next_of_kin_2_relationship}
                phone={details.next_of_kin_2_phone} address={(details.next_of_kin_2_address ?? '').trim()} theme={theme} isLast={customFields.length === 0} />
              {customFields.map((f, i) => (
                <DetailRow key={f.id} icon={<Hash color={colors.yellow} size={16} />} label={f.field_name.toUpperCase()}
                  value={f.field_value} theme={theme} isLast={i === customFields.length - 1} />
              ))}
            </View>

            <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.infoTitle, { color: theme.text }]}>Home Address</Text>
              <DetailRow icon={<MapPin color={colors.yellow} size={16} />} label="UNIT / FLAT NUMBER" value={details.address_unit} theme={theme} />
              <DetailRow icon={<Building2 color={colors.yellow} size={16} />} label="BLOCK / COMPLEX" value={details.address_complex} theme={theme} />
              <DetailRow icon={<MapPin color={colors.yellow} size={16} />} label="STREET ADDRESS" value={details.address_street} theme={theme} />
              <DetailRow icon={<MapPin color={colors.yellow} size={16} />} label="SUBURB" value={details.address_suburb} theme={theme} />
              <DetailRow icon={<MapPin color={colors.yellow} size={16} />} label="CITY / TOWN" value={details.address_city} theme={theme} />
              <DetailRow icon={<MapPin color={colors.yellow} size={16} />} label="PROVINCE" value={details.address_province} theme={theme} />
              <DetailRow icon={<Hash color={colors.yellow} size={16} />} label="POSTAL CODE" value={details.address_postal_code} theme={theme} isLast />
            </View>

            <View style={[styles.infoCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.infoTitle, { color: theme.text }]}>Medical Aid</Text>
              <DetailRow icon={<Briefcase color={colors.yellow} size={16} />} label="MEDICAL AID NAME" value={details.medical_aid_name} theme={theme} />
              <DetailRow icon={<Briefcase color={colors.yellow} size={16} />} label="PLAN" value={details.medical_aid_plan} theme={theme} />
              <DetailRow icon={<Hash color={colors.yellow} size={16} />} label="POLICY NUMBER" value={details.medical_aid_policy_number} theme={theme} isLast />
            </View>
          </>
        )}

        <Text style={[styles.sectionLabel, { color: theme.subtext }]}>PROFILE PICTURE</Text>

        <TouchableOpacity
          style={[styles.action, { backgroundColor: theme.card, borderColor: theme.border }]}
          onPress={() => pick('library')}
          disabled={busy}
        >
          <ImageIcon color={colors.yellow} size={20} />
          <Text style={[styles.actionText, { color: theme.text }]}>
            {avatarUrl ? 'Choose a new photo' : 'Choose a photo'}
          </Text>
        </TouchableOpacity>

        {Platform.OS !== 'web' && (
          <TouchableOpacity
            style={[styles.action, { backgroundColor: theme.card, borderColor: theme.border }]}
            onPress={() => pick('camera')}
            disabled={busy}
          >
            <Camera color={colors.yellow} size={20} />
            <Text style={[styles.actionText, { color: theme.text }]}>Take a photo</Text>
          </TouchableOpacity>
        )}

        {!!avatarUrl && (
          <TouchableOpacity
            style={[styles.action, { backgroundColor: theme.card, borderColor: theme.border }]}
            onPress={handleRemove}
            disabled={busy}
          >
            <Trash2 color="#ef4444" size={20} />
            <Text style={[styles.actionText, { color: '#ef4444' }]}>Remove picture</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20, borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 20, fontWeight: '700' },
  content: { padding: 16, gap: 10, maxWidth: 560, width: '100%', alignSelf: 'center' },
  card: { alignItems: 'center', padding: 24, borderRadius: 16, borderWidth: 1, marginBottom: 8 },
  cameraBadge: {
    position: 'absolute', right: 0, bottom: 0, width: 34, height: 34, borderRadius: 17,
    backgroundColor: colors.yellow, alignItems: 'center', justifyContent: 'center',
  },
  name: { fontSize: 22, fontWeight: '700', marginTop: 14 },
  rolePill: {
    marginTop: 8, backgroundColor: `${colors.yellow}25`,
    paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20,
  },
  roleText: { color: colors.yellow, fontSize: 12, fontWeight: '700' },
  hint: { fontSize: 13, textAlign: 'center', marginTop: 14 },
  sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginTop: 8, marginLeft: 4 },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    padding: 16, borderRadius: 14, borderWidth: 1,
  },
  actionText: { fontSize: 15, fontWeight: '600' },
  infoCard: { padding: 16, borderRadius: 16, borderWidth: 1 },
  infoTitle: { fontSize: 16, fontWeight: '600', marginBottom: 8 },
  detailRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 12 },
  detailIcon: { width: 24, alignItems: 'center' },
  detailLabel: { fontSize: 11, fontWeight: '600', letterSpacing: 0.5, marginBottom: 2 },
  detailValue: { fontSize: 15 },
});