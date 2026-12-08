import { View, Text, TouchableOpacity, Image, Linking, StyleSheet } from 'react-native';
import { fmtHours, calcHours } from '../lib/callouts';
import { OtData, KIND_LABEL, TrailStep, STATUS_INFO } from '../lib/overtimeForm';

const OK = '#10b981';
const BAD = '#ef4444';

type Theme = { card: string; border: string; text: string; subtext: string; muted: string };

// Read-only view of one overtime form, shared by the technician and admin screens.
export default function OvertimeFormDetails({ ot, trail, theme }: { ot: OtData; trail: TrailStep[]; theme: Theme }) {
  const Row = ({ label, value }: { label: string; value?: string | null }) => (
    <View style={[s.row, { borderBottomColor: theme.border }]}>
      <Text style={[s.rowLabel, { color: theme.subtext }]}>{label}</Text>
      <Text style={[s.rowValue, { color: value ? theme.text : theme.muted }]} selectable>{value || '—'}</Text>
    </View>
  );
  const hours = calcHours(ot.overtime?.start, ot.overtime?.end);

  return (
    <View>
      <Row label="Client" value={ot.client_name} />
      <Row label="Date" value={ot.date} />
      <Row label="Site" value={ot.site_name} />
      <Row label="Requester" value={ot.requester} />
      <Row label="Technician" value={`${ot.tech_first_name} ${ot.tech_surname}`.trim()} />
      <Row label="Clock card number" value={ot.clock_card_number} />
      <Row label="TAM job number" value={ot.tam_job_number} />
      <Row label="Client reference number" value={ot.client_reference_number} />
      <Row label="Turnkey invoice number" value={ot.turnkey_invoice_number} />
      <Row label="Callout" value={ot.callout ? 'Yes' : 'No'} />

      <Text style={[s.section, { color: theme.text }]}>Vehicles ({ot.vehicles?.length ?? 0})</Text>
      {(ot.vehicles ?? []).map((v, i) => (
        <View key={i} style={[s.vRow, { borderBottomColor: theme.border }]}>
          <Text style={{ color: theme.subtext, width: 26, fontWeight: '700' }}>{i + 1}.</Text>
          <Text style={{ color: theme.text, flex: 1, fontSize: 15 }} selectable>{v.number}</Text>
          <View style={{ backgroundColor: `${v.result === 'pass' ? OK : BAD}22`, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 4 }}>
            <Text style={{ color: v.result === 'pass' ? OK : BAD, fontWeight: '800', fontSize: 12 }}>
              {v.result === 'pass' ? 'PASS' : 'FAIL'}
            </Text>
          </View>
        </View>
      ))}

      <Text style={[s.section, { color: theme.text }]}>Overtime hours</Text>
      <Row label={KIND_LABEL[ot.overtime.kind]} value={`${ot.overtime.start} to ${ot.overtime.end}  ·  ${fmtHours(hours)}`} />

      <Text style={[s.section, { color: theme.text }]}>Slip</Text>
      {ot.slip?.url ? (
        <TouchableOpacity onPress={() => Linking.openURL(ot.slip.url)} activeOpacity={0.85}>
          <Image source={{ uri: ot.slip.url }} style={[s.img, { borderColor: theme.border }]} resizeMode="contain" />
          <Text style={{ color: theme.muted, fontSize: 12, textAlign: 'center', marginTop: 4 }}>Tap to open full size</Text>
        </TouchableOpacity>
      ) : <Text style={{ color: theme.muted }}>No slip</Text>}

      <Text style={[s.section, { color: theme.text }]}>Technician signature</Text>
      {ot.signature_url
        ? <Image source={{ uri: ot.signature_url }} style={[s.sig, { borderColor: theme.border }]} resizeMode="contain" />
        : <Text style={{ color: theme.muted }}>No signature</Text>}

      <Text style={[s.section, { color: theme.text }]}>Approval</Text>
      {trail.length === 0 && (
        <Text style={{ color: theme.muted, fontSize: 13 }}>
          No approvers were set up for this technician, so nobody can approve this yet. HR needs to add an approval chain for the Overtime Form.
        </Text>
      )}
      {trail.map(t => {
        const info = STATUS_INFO[t.status] ?? { label: t.status, color: theme.muted };
        const label = t.status === 'pending' ? 'Pending' : info.label;
        return (
          <View key={t.approval_order} style={[s.vRow, { borderBottomColor: theme.border }]}>
            <Text style={{ color: theme.subtext, width: 26, fontWeight: '700' }}>{t.approval_order}.</Text>
            <Text style={{ color: theme.text, flex: 1, fontSize: 15 }}>{t.approver_name ?? 'Approver'}</Text>
            <Text style={{ color: info.color, fontWeight: '700', fontSize: 13 }}>{label}</Text>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  row: { paddingVertical: 9, borderBottomWidth: 1 },
  rowLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase' },
  rowValue: { fontSize: 15, marginTop: 2 },
  section: { fontSize: 15, fontWeight: '800', marginTop: 16, marginBottom: 6 },
  vRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, borderBottomWidth: 1 },
  img: { width: '100%', height: 220, borderRadius: 10, borderWidth: 1, backgroundColor: '#fff' },
  sig: { width: 220, height: 90, borderRadius: 8, borderWidth: 1, backgroundColor: '#fff' },
});
