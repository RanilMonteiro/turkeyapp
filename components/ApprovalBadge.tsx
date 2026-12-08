import { View, Text, ViewStyle, StyleProp } from 'react-native';

// Shared look for "you have approvals waiting": the My Approvals tab/card
// turns red and shows how many are waiting. At 0 nothing changes.
export const ALERT_RED = '#dc2626';

// Extra style for a red-alert dashboard card.
export const alertCardStyle: ViewStyle = {
  backgroundColor: ALERT_RED,
  borderWidth: 1.5,
  borderColor: ALERT_RED,
  borderTopColor: ALERT_RED,
};

type Props = {
  count: number;
  /** Pin to the top-right corner of a card instead of sitting in a row. */
  floating?: boolean;
  /** Use on a red background: white badge with a red number. */
  onRed?: boolean;
  style?: StyleProp<ViewStyle>;
};

export default function ApprovalCountBadge({ count, floating, onRed, style }: Props) {
  if (count <= 0) return null;
  return (
    <View
      style={[
        {
          minWidth: 22,
          height: 22,
          paddingHorizontal: 6,
          borderRadius: 11,
          backgroundColor: onRed ? '#ffffff' : ALERT_RED,
          alignItems: 'center',
          justifyContent: 'center',
        },
        floating
          ? { position: 'absolute', top: 10, right: 10 }
          : { marginLeft: 'auto' },
        style,
      ]}
    >
      <Text style={{ color: onRed ? ALERT_RED : '#ffffff', fontSize: 12, fontWeight: '700' }}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  );
}
