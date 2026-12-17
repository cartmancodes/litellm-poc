import { memo, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View } from "react-native";

import { layout, radius, scrim, spacing, themed, type Theme } from "../theme";

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    root: { flex: 1, justifyContent: "flex-end" },
    scrim: { ...StyleSheet.absoluteFill, ...scrim },
    sheet: {
      backgroundColor: theme.panel,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      borderColor: theme.edge,
      borderWidth: 1,
      paddingHorizontal: layout.side,
      paddingTop: spacing.md,
      paddingBottom: spacing.xxl,
      gap: spacing.md,
    },
  });
}
const useStyles = themed(makeStyles);
const KEYBOARD = Platform.OS === "ios" ? "padding" : undefined;

interface SheetProps {
  /** The Modal's test id; the scrim's press target is `${testID}-scrim`. */
  testID: string;
  /** The body's test id. */
  bodyTestID: string;
  /** Closes the sheet: a tap on the scrim, Android's back, a screen reader's escape. Must be stable. */
  onClose: () => void;
  /** Lifts the sheet over the keyboard (a sheet with a field). */
  keyboard?: boolean;
  children: ReactNode;
}

/** A bottom sheet: a sliding Modal over a scrim, with a panel at the bottom for `children`. The
 * panel is modal to a screen reader, whose escape gesture closes it. */
export const Sheet = memo(function Sheet({ testID, bodyTestID, onClose, keyboard = false, children }: SheetProps) {
  const s = useStyles();
  const inner = (
    <>
      <View style={s.scrim} />
      <Pressable testID={`${testID}-scrim`} accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View testID={bodyTestID} accessibilityViewIsModal onAccessibilityEscape={onClose} style={s.sheet}>
        {children}
      </View>
    </>
  );
  return (
    <Modal testID={testID} visible transparent animationType="slide" onRequestClose={onClose}>
      {keyboard ? (
        <KeyboardAvoidingView behavior={KEYBOARD} style={s.root}>
          {inner}
        </KeyboardAvoidingView>
      ) : (
        <View style={s.root}>{inner}</View>
      )}
    </Modal>
  );
});
