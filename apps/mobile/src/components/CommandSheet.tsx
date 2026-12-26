// The two sheets the desk's commands use: the text an ack brings back (/session, /help), and the
// ask before /new. Hub text is drawn as plain `<Text>` only: no links, no markup.
import { memo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { spacing, themed, type, useLargeText, type Theme } from "../theme";
import { Button, Sheet } from "../ui";

/** /new's question, which the sheet puts to the user before anything is sent. */
export const FRESH_QUESTION = "Start a fresh conversation? The current one stays in the journal.";

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    // At a large text size the heading and Close no longer fit side by side: Close goes under it.
    stacked: { flexDirection: "column", alignItems: "flex-start", gap: spacing.sm },
    heading: { ...type.body, fontWeight: "700", color: theme.fg },
    body: { maxHeight: 360 },
    text: { ...type.body, color: theme.fg },
    question: { ...type.body, color: theme.fg },
    buttons: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  });
}
const useStyles = themed(makeStyles);

interface CommandSheetProps {
  /** "Session", "Help". */
  title: string;
  /** The ack's words, already cleaned. */
  text: string;
  /** Must be stable. */
  onClose: () => void;
}

/** An ack's text in a sheet: monospace, selectable, with Close. */
export const CommandSheet = memo(function CommandSheet({ title, text, onClose }: CommandSheetProps) {
  const s = useStyles();
  const large = useLargeText();
  return (
    <Sheet testID="command-sheet" bodyTestID="command-sheet-body" onClose={onClose}>
      <View style={large ? [s.head, s.stacked] : s.head}>
        <Text accessibilityRole="header" style={s.heading}>
          {title}
        </Text>
        <Button label="Close" onPress={onClose} />
      </View>
      {/* Inside the sheet's own scroll: Android scrolls it only when it asks to. */}
      <ScrollView testID="command-sheet-text" style={s.body} nestedScrollEnabled>
        <Text selectable style={s.text}>
          {text}
        </Text>
      </ScrollView>
    </Sheet>
  );
});

interface FreshConfirmProps {
  /** The Mac can't be reached: Start fresh is off. */
  offline: boolean;
  /** Must be stable. */
  onStart: () => void;
  /** Must be stable. */
  onCancel: () => void;
}

/** The ask before /new: nothing is sent until Start fresh. */
export const FreshConfirm = memo(function FreshConfirm({ offline, onStart, onCancel }: FreshConfirmProps) {
  const s = useStyles();
  return (
    <Sheet testID="fresh-confirm" bodyTestID="fresh-confirm-sheet" onClose={onCancel}>
      <Text accessibilityRole="header" style={s.question}>
        {FRESH_QUESTION}
      </Text>
      <View style={s.buttons}>
        <Button label="Cancel" onPress={onCancel} />
        <Button label="Start fresh" variant="accent" onPress={onStart} disabled={offline} />
      </View>
    </Sheet>
  );
});
