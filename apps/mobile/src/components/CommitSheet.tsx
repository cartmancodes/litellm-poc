// The Changes screen's two sheets: the commit message, sent behind Face ID, and "Open PR on the
// desk", which only says what to run at the Mac. The phone commits everything in the session's
// workspace; it never pushes, opens a pull request or commits part of the changes.
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import { UNLOCK_TITLE, confirmBiometric } from "../auth";
import { COMMIT_CHARS, COMMIT_REASON, PR_COMMAND, PR_INTRO } from "../changes";
import { radius, spacing, themed, type, useTheme, type Theme } from "../theme";
import { Button, Sheet } from "../ui";
import { Refusal } from "../client/HubClient";
import { useAlive } from "../hooks/useAlive";
import { useLatest } from "../hooks/useLatest";
import { failure, type Send } from "../send";

/** Said in the sheet when the phone can't ask for Face ID: nothing is committed without it. */
export const NO_FACE_ID_COMMIT = `${UNLOCK_TITLE} isn't set up on this phone, so it can't commit from here.`;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    heading: { ...type.body, fontWeight: "700", color: theme.fg },
    text: { ...type.body, color: theme.fg },
    input: {
      ...type.body,
      minHeight: 120,
      maxHeight: 240,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      color: theme.fg,
      backgroundColor: theme.bg,
      borderColor: theme.edge,
      borderWidth: 1,
      borderRadius: radius.md,
      textAlignVertical: "top",
    },
    command: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      backgroundColor: theme.bg,
      borderColor: theme.edge,
      borderWidth: 1,
      borderRadius: radius.md,
    },
    buttons: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: spacing.sm },
  });
}
const useStyles = themed(makeStyles);

interface CommitSheetProps {
  session: string;
  /** The message as the sheet opens: the session's first prompt as one line (`firstPrompt`), read
   * by the screen as it opens the sheet. Only the first value is read, so the session's stream
   * never draws the sheet again. */
  initialMessage: string;
  /** Sends to the session's Mac (the commit). Must be stable. */
  send: Send;
  /** What the commit takes, from the screen's last listing ("Commits 3 files, including 1 new"),
   * or null with none in. */
  scope: string | null;
  /** The Mac can't be reached, or an approval waits: Commit is off, and a commit whose Face ID
   * check ends meanwhile is not sent. */
  blocked: boolean;
  /** The Mac committed; runs with its ack even when the sheet has gone. Must be stable. */
  onCommitted: (ack: unknown) => void;
  /** The commit went and its answer was lost: it may have committed. The sheet stays, with the
   * words that say so; the screen asks for the changes again, which show whether it did. Runs
   * even when the sheet has gone. Must be stable. */
  onLost: () => void;
  /** Must be stable. */
  onClose: () => void;
}

/**
 * The commit message, prefilled with the session's first prompt as one line, and Commit: Face ID
 * every time, whatever the Face ID to allow setting (a commit changes the repository), then one
 * `commit`, of everything in the workspace, untracked files too, as the line under the heading
 * says. One at a time: a second tap while Face ID is up or the commit is out does nothing, and
 * the sheet stays until the commit's answer is in, so it is seen and no second sheet can send
 * another. A refusal is shown in the hub's words, and the message stays. It is the answer to that
 * tap: when Commit goes off (the link drops, an approval comes) it goes, so the sheet never shows
 * an old reason beside a new one. The words for a lost answer stay: they are still true.
 */
export const CommitSheet = memo(function CommitSheet({ session, initialMessage, send, scope, blocked, onCommitted, onLost, onClose }: CommitSheetProps) {
  const theme = useTheme();
  const s = useStyles();
  const [message, setMessage] = useState(initialMessage);
  const alive = useAlive();
  // "checking": the Face ID prompt is up. "sending": the commit is out, waiting for its ack.
  const [stage, setStage] = useState<"checking" | "sending" | null>(null);
  const [failed, setFailed] = useState<{ text: string; lost: boolean } | null>(null);
  const out = useRef(false);
  const sending = useRef(false);
  // Read after Face ID, in the commit itself so no frame passes unseen: whether it may still go.
  const blockedNow = useLatest(blocked);

  const commit = useCallback(async () => {
    const text = message;
    if (out.current || blockedNow.current || text.trim() === "") return;
    out.current = true;
    setFailed(null);
    setStage("checking");
    try {
      const checked = await confirmBiometric(COMMIT_REASON);
      if (checked === "unavailable") {
        if (alive()) setFailed({ text: NO_FACE_ID_COMMIT, lost: false });
        return;
      }
      // Cancelled or no match, the sheet gone, or the Mac out of reach or an approval come
      // while the prompt was up: nothing is sent.
      if (checked !== "ok" || !alive() || blockedNow.current) return;
      setStage("sending");
      sending.current = true;
      const ack = await send({ type: "commit", session, message: text });
      onCommitted(ack);
    } catch (error) {
      const lost = error instanceof Refusal && error.code === "lost";
      if (lost) onLost();
      if (alive()) setFailed({ text: failure(error).text, lost });
    } finally {
      out.current = false;
      sending.current = false;
      if (alive()) setStage(null);
    }
  }, [message, send, session, alive, onCommitted, onLost, blockedNow]);
  const press = useCallback(() => void commit(), [commit]);
  useEffect(() => {
    if (blocked) setFailed((shown) => (shown?.lost ? shown : null));
  }, [blocked]);
  const close = useCallback(() => {
    if (!sending.current) onClose();
  }, [onClose]);

  const busy = stage !== null;
  const off = blocked || busy || message.trim() === "";
  return (
    <Sheet testID="commit-sheet" bodyTestID="commit-sheet-body" keyboard onClose={close}>
      <Text accessibilityRole="header" style={s.heading}>
        Commit
      </Text>
      {scope !== null ? <Text style={s.text}>{scope}</Text> : null}
      <TextInput
        accessibilityLabel="Commit message"
        multiline
        maxLength={COMMIT_CHARS}
        placeholder="Commit message"
        placeholderTextColor={theme.muted}
        value={message}
        onChangeText={setMessage}
        style={s.input}
      />
      {failed !== null ? (
        <Text accessibilityLiveRegion="polite" style={s.text}>
          {failed.text}
        </Text>
      ) : null}
      <View style={s.buttons}>
        <Button label="Cancel" disabled={stage === "sending"} onPress={close} />
        <Button label="Commit" accessibilityLabel="Commit the changes" variant="primary" disabled={off} busy={busy} onPress={press} />
      </View>
    </Sheet>
  );
});

/** "Open PR on the desk": the command to run at the Mac, to select and copy, and Close. It sends
 * nothing. */
export const PrSheet = memo(function PrSheet({ onClose }: { onClose: () => void }) {
  const s = useStyles();
  return (
    <Sheet testID="pr-sheet" bodyTestID="pr-sheet-body" onClose={onClose}>
      <Text style={s.text}>{PR_INTRO}</Text>
      <View style={s.command}>
        {/* The terminal look's one face, monospace (type.body). */}
        <Text selectable style={s.text}>
          {PR_COMMAND}
        </Text>
      </View>
      <View style={s.buttons}>
        <Button label="Close" onPress={onClose} />
      </View>
    </Sheet>
  );
});
