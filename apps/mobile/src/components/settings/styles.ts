// What the Settings screen's cards share: their rows, rules and lines of words. The colours are
// the theme's, given where each is drawn.
import { StyleSheet } from "react-native";

import { radius, spacing } from "../../theme";

export const styles = StyleSheet.create({
  row: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  rule: { borderTopWidth: 1 },
  right: { textAlign: "right" },
  actions: { flexDirection: "row", gap: spacing.md, paddingVertical: spacing.sm },
  rename: { gap: spacing.xs, paddingTop: spacing.sm },
  field: { minHeight: 44, borderWidth: 1, borderRadius: radius.card, paddingHorizontal: spacing.md },
  add: { alignSelf: "flex-start", paddingHorizontal: 0 },
  switchRow: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.md },
  grow: { flex: 1 },
  words: { paddingBottom: spacing.sm },
});
