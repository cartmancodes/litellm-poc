// What the Settings screen's cards share: their rows, rules and lines of words. The colours are
// the theme's, given where each is drawn.
import { StyleSheet } from "react-native";

import { radius, spacing } from "../../theme";

export const styles = StyleSheet.create({
  // A row of the card; at a large text size what is on its right wraps under it.
  row: { minHeight: 44, flexDirection: "row", flexWrap: "wrap", alignContent: "center", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  rule: { borderTopWidth: 1 },
  right: { textAlign: "right" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, paddingVertical: spacing.sm },
  rename: { gap: spacing.xs, paddingTop: spacing.sm },
  field: { minHeight: 44, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: spacing.md },
  add: { alignSelf: "flex-start", paddingHorizontal: 0 },
  switchRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.md },
  // The room the rest of its row leaves, and never less than 160 pt (or the row wraps).
  grow: { flexBasis: 0, flexGrow: 1, flexShrink: 1, minWidth: 160 },
  words: { paddingBottom: spacing.sm },
});
