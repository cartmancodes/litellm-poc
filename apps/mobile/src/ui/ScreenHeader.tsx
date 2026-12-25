import { memo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { CHROME_SCALE, spacing, themed, type, type Theme } from "../theme";
import { Button } from "./Button";

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // A screen with one behind it: a bar of its own height, which a larger text size grows.
    back: { minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.sm },
    // A screen of the drawer: as tall as its buttons, with room under.
    menu: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.sm, paddingBottom: spacing.md },
    title: { flex: 1, alignItems: "center" },
    heading: { ...type.body, fontWeight: "700", color: theme.fg },
    sub: { ...type.label, color: theme.muted },
    spacer: { width: 44 },
  });
}
const useStyles = themed(makeStyles);

interface ScreenHeaderProps {
  title: string;
  /** A line of context under the title, one line long. */
  sub?: string;
  /** `back`: ‹ for a screen opened over another; `menu`: ☰ for a screen of the drawer. */
  left: "back" | "menu";
  /** What the left button does. Must be stable. */
  onLeft: () => void;
  /** A control on the right; room of the left button's width when not given. */
  right?: ReactNode;
}

/** A screen's header: the left button, the title (a header to a screen reader) with its line, and
 * what is on the right. Under the safe area's top, which the screen leaves. */
export const ScreenHeader = memo(function ScreenHeader({ title, sub, left, onLeft, right }: ScreenHeaderProps) {
  const s = useStyles();
  return (
    <View style={left === "back" ? s.back : s.menu}>
      {left === "back" ? (
        <Button label="‹" accessibilityLabel="Back" variant="bare" maxFontSizeMultiplier={CHROME_SCALE} onPress={onLeft} />
      ) : (
        <Button label="☰" accessibilityLabel="Menu" variant="bare" maxFontSizeMultiplier={CHROME_SCALE} onPress={onLeft} />
      )}
      <View style={s.title}>
        <Text accessibilityRole="header" style={s.heading}>
          {title}
        </Text>
        {sub !== undefined ? (
          <Text numberOfLines={1} style={s.sub}>
            {sub}
          </Text>
        ) : null}
      </View>
      {right ?? <View style={s.spacer} />}
    </View>
  );
});
