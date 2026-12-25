import { memo, useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { CatalogInfo, Phase } from "../protocol";
import { rawOf } from "../macs";
import { engineModel, headMode, type SessionHead } from "../conversationWords";
import { spacing, themed, type, useLargeText, type Theme } from "../theme";
import { Button, Label, Sheet } from "../ui";
import { useAction } from "../hooks/useAction";
import type { Send } from "../send";

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    // At a large text size the heading and Close no longer fit side by side: Close goes under it.
    stacked: { flexDirection: "column", alignItems: "flex-start", gap: spacing.sm },
    heading: { ...type.body, fontWeight: "700", color: theme.fg },
    field: { gap: 2 },
    value: { ...type.body, color: theme.fg },
    end: { gap: spacing.sm, borderTopWidth: 1, borderTopColor: theme.edge, paddingTop: spacing.md },
    endRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
    question: { ...type.body, color: theme.fg },
    failure: { ...type.body, color: theme.fg },
  });
}
const useStyles = themed(makeStyles);

interface SessionInfoSheetProps {
  /** The sheet is up. Its End stays while it is down: a sent End, its failure and "Ending…" are
   * there again when it opens before the phase moves on. */
  open: boolean;
  session: string;
  /** Must be stable. */
  send: Send;
  catalog: CatalogInfo | null;
  head: SessionHead;
  /** The session's workspace, kept past its place in the list. */
  workspace: string | undefined;
  /** The session takes commands: End is offered when it is idle. */
  live: boolean;
  /** Where the session's connection is: End is offered when it is idle. */
  phase: Phase | undefined;
  /** The Mac can't be reached: End sends nothing. */
  offline: boolean;
  /** Closes the sheet. Must be stable. */
  onClose: () => void;
  /** "Changes ›" was pressed, after the sheet closes: open the Changes screen. Must be stable. */
  onChanges: () => void;
}

/**
 * Session info, from the ▾ menu: the session's engine and model, mode, workspace and id, "Changes ›",
 * and End for an idle session that takes commands, asked first. Drawn only while `open`; what End
 * has done is kept while it is closed. A new phase is a new situation: a half-made End means
 * nothing now, and an End the Mac took waits for the session to leave.
 */
export const SessionInfoSheet = memo(function SessionInfoSheet({
  open,
  session,
  send,
  catalog,
  head,
  workspace,
  live,
  phase,
  offline,
  onClose,
  onChanges,
}: SessionInfoSheetProps) {
  const s = useStyles();
  const large = useLargeText();
  const control = useAction(send);
  const { run } = control;
  const [ending, setEnding] = useState(false);
  const [ended, setEnded] = useState(false);
  const [seen, setSeen] = useState(phase);
  if (seen !== phase) {
    setSeen(phase);
    setEnding(false);
    setEnded(false);
  }
  const hide = useCallback(() => {
    onClose();
    setEnding(false);
  }, [onClose]);
  const askEnd = useCallback(() => {
    if (!offline) setEnding(true);
  }, [offline]);
  const keep = useCallback(() => setEnding(false), []);
  const toChanges = useCallback(() => {
    hide();
    onChanges();
  }, [hide, onChanges]);
  const end = useCallback(() => {
    if (offline) return;
    setEnding(false);
    run({ type: "end", session }, () => setEnded(true));
  }, [offline, run, session]);
  const canEnd = live && phase === "idle";
  const endOff = control.busy || ended || offline;

  if (!open) return null;
  return (
    <Sheet testID="info" bodyTestID="info-body" onClose={hide}>
      <View style={large ? [s.head, s.stacked] : s.head}>
        <Text accessibilityRole="header" style={s.heading}>
          Session info
        </Text>
        <Button label="Close" onPress={hide} />
      </View>
      <Field label="Engine / model" value={engineModel(catalog, head)} />
      <Field label="Mode" value={headMode(catalog, head)} />
      <Field label="Workspace" value={workspace ?? ""} />
      <Field label="Session" value={rawOf(session) ?? session} />
      <View style={s.endRow}>
        <Button label="Changes ›" accessibilityLabel="Changes" onPress={toChanges} />
      </View>
      {canEnd ? (
        <View style={s.end}>
          {ending ? (
            <View style={s.endRow}>
              <Text style={s.question}>End this session?</Text>
              <Button label="Yes, end it" variant="accent" onPress={end} disabled={offline} />
              <Button label="Keep it" onPress={keep} />
            </View>
          ) : (
            <View style={s.endRow}>
              <Button
                label={ended ? "Ending…" : "End session"}
                onPress={askEnd}
                disabled={endOff}
                busy={control.busy || ended}
              />
            </View>
          )}
          {control.failed ? (
            <View accessibilityLiveRegion="polite">
              <Text style={s.failure}>{control.failed.text}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
});

function Field({ label, value }: { label: string; value: string }) {
  const s = useStyles();
  return (
    <View style={s.field}>
      <Label>{label}</Label>
      <Text selectable style={s.value}>
        {value}
      </Text>
    </View>
  );
}
