import { memo } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { useAnnounce } from "../hooks/useAnnounce";
import { spacing, themed, type, type Theme } from "../theme";
import { Button } from "./Button";

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    line: { gap: spacing.sm },
    body: { ...type.body, color: theme.fg },
    caption: { ...type.caption, color: theme.fg },
    muted: { color: theme.muted },
    amber: { color: theme.amber },
    // Full strength even when off: the screens that turn it off grey everything under them.
    action: { alignSelf: "flex-start", opacity: 1 },
  });
}
const useStyles = themed(makeStyles);

interface StatusLineProps {
  /** What a screen reader says when it changes: the words, drawn as plain text. */
  text: string;
  /** The text colour: the usual one when not given. */
  tone?: "muted" | "amber";
  /** `caption`: the small type of the Settings cards; `body` otherwise. */
  size?: "body" | "caption";
  /** An outline button under the words (Try again). `disabled`: it does nothing and says so. */
  action?: { label: string; onPress: () => void; disabled?: boolean };
  /** The screen's own spacing around the line. */
  style?: StyleProp<ViewStyle>;
}

/** A line of words that says how something went (a failure, a notice). A screen reader speaks it
 * when it appears or its words change: on Android as a polite live region, on iOS (which has no
 * live regions) as an announcement. */
export const StatusLine = memo(function StatusLine({ text, tone, size = "body", action, style }: StatusLineProps) {
  const s = useStyles();
  useAnnounce(text);
  return (
    <View accessibilityLiveRegion="polite" style={[s.line, style]}>
      <Text style={[size === "caption" ? s.caption : s.body, tone === undefined ? null : s[tone]]}>{text}</Text>
      {action ? <Button label={action.label} variant="outline" disabled={action.disabled} onPress={action.onPress} style={s.action} /> : null}
    </View>
  );
});
