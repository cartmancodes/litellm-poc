import { memo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { radius, spacing, themed, type, type Theme } from "../theme";

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    strip: { paddingVertical: spacing.sm, paddingHorizontal: spacing.lg, borderRadius: radius.md, backgroundColor: theme.panel },
    muted: { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.edge },
    amber: { borderWidth: 1, borderColor: theme.amber },
    inset: { marginHorizontal: spacing.lg, marginBottom: spacing.sm },
    mutedText: { ...type.body, color: theme.muted },
    amberText: { ...type.body, color: theme.amber, fontWeight: "600" },
  });
}
const useStyles = themed(makeStyles);

interface StripProps {
  /** `muted`: a hairline edge, quiet words (what is not so); `amber`: an amber outline and bold
   * words (a warning). */
  tone: "amber" | "muted";
  /** What a screen reader says for the strip, as one thing: its words. */
  label: string;
  /** Margins to the screen's sides and the content under it, for a screen with no padding of its own. */
  inset?: boolean;
  /** Announced when it appears or changes, as an alert. */
  alert?: boolean;
  /** The words, drawn as text. */
  children: ReactNode;
}

/** A line of words on a panel over a screen's content: why it is not live, or a warning. */
export const Strip = memo(function Strip({ tone, label, inset = false, alert = false, children }: StripProps) {
  const s = useStyles();
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole={alert ? "alert" : undefined}
      accessibilityLiveRegion={alert ? "polite" : undefined}
      style={[s.strip, s[tone], inset ? s.inset : null]}
    >
      <Text style={tone === "amber" ? s.amberText : s.mutedText}>{children}</Text>
    </View>
  );
});
