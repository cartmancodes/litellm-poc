import { memo } from "react";
import { Platform, Switch, Text, View } from "react-native";

import { light, type, useTheme } from "../../theme";
import { styles } from "./styles";

interface SwitchRowProps {
  label: string;
  /** What a screen reader says for the switch; the label when not given. */
  accessibilityLabel?: string;
  value: boolean;
  disabled?: boolean;
  /** Whether this is its card's first row (the default). A row that is not (`first={false}`) draws a
   * rule above itself. */
  first?: boolean;
  onValueChange?: (on: boolean) => void;
}

/** One row of switches: the label on the left, the switch on the right. A disabled switch says so to
 * a screen reader, and in light mode its dimmed off track is drawn in the muted ink, which the
 * system's dimming leaves visible on the card, where the pale system track all but vanished. On
 * iOS that is the switch's background (`ios_backgroundColor`), which shows through the off track;
 * `trackColor.false` is only the outline it shrinks into there. */
export const SwitchRow = memo(function SwitchRow({ label, accessibilityLabel, value, disabled = false, first = true, onValueChange }: SwitchRowProps) {
  const theme = useTheme();
  const dimLight = disabled && theme === light;
  return (
    <View style={[styles.switchRow, first ? null : [styles.rule, { borderTopColor: theme.edge }]]}>
      <View style={styles.grow}>
        <Text style={[type.body, { color: disabled ? theme.muted : theme.fg }]}>{label}</Text>
      </View>
      <Switch
        accessibilityRole={SWITCH_ROLE}
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled, checked: value }}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        hitSlop={HIT}
        trackColor={{ false: dimLight ? theme.muted : theme.edge, true: theme.accent }}
        ios_backgroundColor={dimLight ? theme.muted : undefined}
      />
    </View>
  );
});

const HIT = { top: 8, bottom: 8, left: 8, right: 8 } as const;
/** On iOS, `none`: given a role, React Native sets the native switch's accessibility traits from it,
 * over the switch's own, which then never said "dimmed" (VoiceOver read a disabled switch as one it
 * could flip). With none the switch's own traits stand: "switch button", its value, and "dimmed". */
const SWITCH_ROLE = Platform.OS === "ios" ? "none" : "switch";
