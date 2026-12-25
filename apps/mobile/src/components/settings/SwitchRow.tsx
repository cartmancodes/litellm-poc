import { memo } from "react";
import { Switch, Text, View } from "react-native";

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
 * a screen reader (iOS's switch keeps its own `enabled` out of the accessibility tree), and in light
 * mode its dimmed off track is drawn in the muted ink, which the system's dimming leaves visible on
 * the card, where the edge colour all but vanished. */
export const SwitchRow = memo(function SwitchRow({ label, accessibilityLabel, value, disabled = false, first = true, onValueChange }: SwitchRowProps) {
  const theme = useTheme();
  return (
    <View style={[styles.switchRow, first ? null : [styles.rule, { borderTopColor: theme.edge }]]}>
      <View style={styles.grow}>
        <Text style={[type.body, { color: disabled ? theme.muted : theme.fg }]}>{label}</Text>
      </View>
      <Switch
        accessibilityRole="switch"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled, checked: value }}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        hitSlop={HIT}
        trackColor={{ false: disabled && theme === light ? theme.muted : theme.edge, true: theme.accent }}
      />
    </View>
  );
});

const HIT = { top: 8, bottom: 8, left: 8, right: 8 } as const;
