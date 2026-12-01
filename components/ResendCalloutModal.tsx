import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Modal, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { Check, Send } from 'lucide-react-native';
import { supabase } from '../lib/supabase';
import { notify } from '../lib/notify';
import { resendCallout, sentSummary } from '../lib/resendCallout';

// Admin "Resend callout" sheet: pick who it goes to (the callout's branches
// are pre-selected, add more if nobody is picking it up) and send it again.

type Props = {
  visible: boolean;
  callout: { id: string; title: string; site_name: string; branch_ids?: string[] | null; resend_count?: number | null; last_sent_at?: string | null } | null;
  isDark: boolean;
  onClose: () => void;
  onSent: () => void;
};

type Branch = { id: string; name: string; techCount: number };

export default function ResendCalloutModal({ visible, callout, isDark, onClose, onSent }: Props) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const t = {
    card: isDark ? '#0f172a' : '#ffffff',
    border: isDark ? '#334155' : '#e2e8f0',
    text: isDark ? '#ffffff' : '#1e293b',
    sub: isDark ? '#94a3b8' : '#64748b',
    input: isDark ? '#1e293b' : '#f1f5f9',
  };

  useEffect(() => {
    if (!visible || !callout) return;
    setSelected(callout.branch_ids ?? []);
    setLoading(true);
    (async () => {
      const [{ data: b }, { data: techs }] = await Promise.all([
        supabase.from('branches').select('id, name').order('name'),
        supabase.from('profiles').select('branch_id').eq('role', 'technician').eq('is_archived', false),
      ]);
      const counts: Record<string, number> = {};
      (techs ?? []).forEach((x: any) => { if (x.branch_id) counts[x.branch_id] = (counts[x.branch_id] ?? 0) + 1; });
      setBranches((b ?? []).map((x: any) => ({ id: x.id, name: x.name, techCount: counts[x.id] ?? 0 })));
      setLoading(false);
    })();
  }, [visible, callout?.id]);

  if (!callout) return null;

  const toggle = (id: string) => setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  const willNotify = branches.filter(b => selected.includes(b.id)).reduce((n, b) => n + b.techCount, 0);

  async function send() {
    if (!callout || sending) return;
    if (selected.length === 0) { notify('Choose a branch', 'Pick at least one branch to send this callout to.'); return; }
    setSending(true);
    const res = await resendCallout(callout.id, selected);
    setSending(false);

    if (!res.ok) { notify('Could not resend', res.error); return; }

    const extra = res.noPushToken > 0
      ? ` ${res.noPushToken} technician${res.noPushToken === 1 ? '' : 's'} can't get a notification (they haven't opened the app on their phone), but they will still see it under Available.`
      : '';
    notify('Callout resent', `Notification sent to ${res.notified} technician${res.notified === 1 ? '' : 's'}.${extra}`, () => { onSent(); onClose(); });
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: t.card, borderColor: t.border }]}>
          <Text style={{ color: t.text, fontSize: 18, fontWeight: '800' }}>Resend callout</Text>
          <Text style={{ color: '#fbbf24', fontWeight: '600', marginTop: 4 }} numberOfLines={1}>{callout.title}</Text>
          <Text style={{ color: t.sub, fontSize: 12, marginTop: 2 }}>
            {callout.site_name}  ·  {sentSummary(callout.resend_count, callout.last_sent_at)}
          </Text>

          <Text style={{ color: t.sub, fontSize: 12, fontWeight: '700', marginTop: 18, marginBottom: 8 }}>SEND TO BRANCHES</Text>
          {loading ? (
            <ActivityIndicator color="#fbbf24" style={{ marginVertical: 16 }} />
          ) : branches.length === 0 ? (
            <Text style={{ color: t.sub }}>No branches found.</Text>
          ) : (
            <ScrollView style={{ maxHeight: 220 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {branches.map(b => {
                  const on = selected.includes(b.id);
                  return (
                    <TouchableOpacity
                      key={b.id}
                      onPress={() => toggle(b.id)}
                      style={[styles.chip, { borderColor: on ? '#fbbf24' : t.border, backgroundColor: on ? '#fbbf2420' : t.input }]}
                    >
                      {on && <Check color="#fbbf24" size={14} />}
                      <Text style={{ color: on ? '#fbbf24' : t.text, fontWeight: '600', fontSize: 13 }}>
                        {b.name} ({b.techCount})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          )}

          <Text style={{ color: t.sub, fontSize: 12, marginTop: 12 }}>
            {willNotify} technician{willNotify === 1 ? '' : 's'} will be notified again. Add branches if nobody is picking it up.
          </Text>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
            <TouchableOpacity style={[styles.btn, { borderWidth: 1, borderColor: t.border }]} onPress={onClose} disabled={sending}>
              <Text style={{ color: t.text, fontWeight: '700' }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: '#fbbf24', flex: 1.4 }, sending && { opacity: 0.6 }]} onPress={send} disabled={sending}>
              {sending ? <ActivityIndicator color="#000" /> : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Send color="#000" size={16} />
                  <Text style={{ color: '#000', fontWeight: '800' }}>Resend now</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  sheet: { width: '100%', maxWidth: 440, borderWidth: 1, borderRadius: 20, padding: 20 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8 },
  btn: { height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flex: 1 },
});
