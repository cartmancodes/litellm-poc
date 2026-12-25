import { memo, type ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { radius, spacing, type, useFontScale, useTheme } from "../theme";

interface CardProps {
  /** Notched into the top border. */
  title?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  children: ReactNode;
}

/** A 1 px bordered card with a 12 px radius, its title (when it has one) sitting on the top
 * border over the card's own background, so the border looks cut there. The title is in the flow,
 * half its last line over the border and half under it, at any text size: a long one wraps (its
 * lines above the card) and is never cut, and never lies over what the card holds. */
export const Card = memo(function Card({ title, style, testID, children }: CardProps) {
  const theme = useTheme();
  // Half the title's line, as the system's text size scales it.
  const half = (type.label.lineHeight / 2) * useFontScale();
  const box = (
    <View
      testID={testID}
      style={[styles.card, { borderColor: theme.edge, backgroundColor: theme.bg }, title ? { paddingTop: half + TITLE_GAP } : null, style]}
    >
      {children}
    </View>
  );
  if (!title) return box;
  // What the title rises over the card past its default half line is room above the card, so a
  // larger title never reaches what is over it.
  return (
    <View style={{ paddingTop: Math.max(0, half - type.label.lineHeight / 2) }}>
      <Text style={[type.label, styles.title, { marginTop: BORDER - half, marginBottom: -BORDER - half, backgroundColor: theme.bg, color: theme.muted }]}>
        {title}
      </Text>
      {box}
    </View>
  );
});

/** The card's border. The title's middle sits on its inside edge: one point under the card's top. */
const BORDER = 1;
/** Between the title's last line and what the card holds. */
const TITLE_GAP = spacing.sm;

const styles = StyleSheet.create({
  card: { borderWidth: BORDER, borderRadius: radius.card, padding: spacing.md },
  // Over the border (drawn after it), from where the card's padding starts (past its 1 px border).
  title: {
    zIndex: 1,
    alignSelf: "flex-start",
    marginLeft: spacing.md - spacing.xs + BORDER,
    marginRight: spacing.md,
    paddingHorizontal: spacing.xs,
    fontWeight: "700",
  },
});
