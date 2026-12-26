import { FlashList, type ListRenderItem } from "@shopify/flash-list";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ASK_AGAIN,
  BINARY_NOTE,
  CLIPPED_NOTE,
  LOADING_DIFF,
  NOT_A_REPOSITORY,
  NO_TESTS,
  branchLines,
  changeSummary,
  commitScope,
  committedText,
  firstPrompt,
  lastChecks,
  rowKey,
  type ChangeRow,
} from "../src/changes";
import { useChangesLoader } from "../src/changesLoader";
import type { ListedFile } from "../src/client/answers";
import { CommitSheet, PrSheet } from "../src/components/CommitSheet";
import { DiffLineRow, DiffNote, FileRow } from "../src/components/FileRow";
import { HubBanner } from "../src/components/HubBanner";
import { useAlive } from "../src/hooks/useAlive";
import { useGoBack } from "../src/hooks/useGoBack";
import { FIELD_CHARS, field } from "../src/model/text";
import { useSend } from "../src/send";
import { useLastWorkspace, useSessionKey, useWatchSession } from "../src/sessionLifecycle";
import { sessionName } from "../src/sessionWords";
import { entriesNow, octetStore, useApprovals, useEntries, useLinkState } from "../src/store";
import { dim, layout, radius, spacing, themed, type, useLargeText, type Theme } from "../src/theme";
import { showToast } from "../src/toast";
import { Card, ScreenHeader, StatusLine } from "../src/ui";
import { useInboxWhenUnpaired } from "../src/unpair";

const LOADING = "Loading changes…";
const NO_CHANGES = "Nothing changed since the last commit";

const NO_FILES: ListedFile[] = [];
const keyOf = (item: ChangeRow): string => item.key;
const typeOf = (item: ChangeRow): string => item.kind;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.bg },
    body: { flex: 1 },
    greyed: { opacity: 0.6 },
    list: { paddingTop: spacing.sm, paddingBottom: spacing.lg },
    empty: { ...type.body, color: theme.muted, paddingHorizontal: layout.side, paddingVertical: spacing.lg },
    status: { paddingHorizontal: layout.side, paddingVertical: spacing.md },
    footer: { gap: spacing.xl, paddingHorizontal: layout.side, paddingTop: spacing.lg },
    more: { ...type.label, color: theme.muted },
    actions: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: layout.side, paddingTop: spacing.md },
    // At a large text size the two no longer fit side by side: one over the other, full width.
    stacked: { flexDirection: "column" },
    whole: { flex: 0 },
    action: {
      minHeight: 52,
      minWidth: 44,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: spacing.md,
      borderRadius: radius.card,
      borderWidth: 1,
    },
    commit: { flex: 1, borderColor: theme.edge },
    // A label wraps, centred, past the button's width (the button grows): what a tap does is
    // never cut short, at any text size.
    commitLabel: { ...type.body, textAlign: "center", color: theme.fg },
    pr: { flex: 1.5, borderColor: theme.accent, backgroundColor: theme.accent },
    prLabel: { ...type.body, fontWeight: "700", textAlign: "center", color: theme.bg },
    actionOff: { opacity: dim.off },
  });
}
const useStyles = themed(makeStyles);

/**
 * Changes, opened from a file-edit tool entry's "view ›" (`/changes?id=<session>&file=<path>`, that
 * file open) or from Usage's or Session info's "Changes ›": what the session's workspace changed
 * against HEAD, each file's diff on a tap, the last test run (Checks) and the branch.
 *
 * What is asked for and when (the listing whenever the connection is again ready, each diff by
 * the raw path once the listing is in, two at a time) is `ChangesLoader`'s (src/changesLoader.ts).
 * Everything the hub sent is drawn cleaned, as plain text; the raw path never is.
 *
 * Under the list, Commit opens the commit sheet (Face ID every time, then `commit` of everything
 * in the workspace; off while the Mac can't be reached or an approval waits), and "Open PR on the
 * desk" shows the command to run at the Mac and sends nothing.
 */
export default function Changes() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ file?: string | string[] }>();
  const file = typeof params.file === "string" ? field(params.file, FIELD_CHARS) : "";
  // The key names the Mac the session is on: its link and its commands.
  const { id, macId } = useSessionKey();
  // Its Mac unpaired: back to the Inbox.
  useInboxWhenUnpaired(id);
  // No id, or one that is not a key, names no session on any Mac: nothing is asked of a Mac,
  // and the screen has no link of its own to show (it never borrows another Mac's).
  const known = macId !== null;
  const hub = useLinkState(macId ?? "");
  const focused = useIsFocused();
  const send = useSend(id);
  const alive = useAlive();
  const waiting = useApprovals(id).length > 0;

  // The session streams while this screen is in front, as it does for Usage: Checks is live.
  useWatchSession(id, { listedOnly: true });

  const lastWorkspace = useLastWorkspace(id);
  const name = sessionName(lastWorkspace);

  // The listing and the diffs, asked for only while the session's Mac is ready.
  const ready = known && hub === "ready";
  const { view, loader } = useChangesLoader(id, file, send, ready);
  const { listing, expanded, diffs } = view;
  // Pull to refresh is always there, and does nothing while the Mac can't be reached: taking it
  // away changes the scroll view's children on iOS, which remounts the list's rows, and FlashList's
  // scroll anchor then drew them about a million points down (after every trip to the background).
  const pull = useCallback(() => {
    if (ready) loader.load(true);
  }, [loader, ready]);
  const retry = useCallback(() => loader.load(false), [loader]);
  const toggle = useCallback((raw: string) => loader.toggle(raw), [loader]);

  // The commit and PR sheets. A commit's ack toasts even if the screen has gone (the Mac did
  // commit); with the screen still here, the sheet closes and the listing is asked for again. A
  // commit whose answer was lost may have gone through: the listing is asked for again, and the
  // sheet stays with the words that say so.
  const [sheet, setSheet] = useState<"commit" | "pr" | null>(null);
  // The commit message as the sheet opens, read then (each time it opens): the session's first
  // prompt as one line.
  const [initialMessage, setInitialMessage] = useState("");
  const openCommit = useCallback(() => {
    setInitialMessage(firstPrompt(entriesNow(octetStore, id)));
    setSheet("commit");
  }, [id]);
  const openPr = useCallback(() => setSheet("pr"), []);
  const closeSheet = useCallback(() => setSheet(null), []);
  const committed = useCallback(
    (ack: unknown) => {
      showToast(committedText(ack, loader.snapshot().branch));
      if (!alive()) return;
      setSheet(null);
      loader.load(false);
    },
    [alive, loader],
  );
  const relist = useCallback(() => {
    if (alive()) loader.load(false);
  }, [alive, loader]);

  const back = useGoBack();

  const files = listing.frame?.files ?? NO_FILES;
  const more = listing.frame?.more ?? 0;
  // With the listing failed, nothing is fresh: a diff not in waits for the next listing.
  const stuck = listing.failed !== null;
  const items = useMemo(() => {
    const out: ChangeRow[] = [];
    for (const f of files) {
      const raw = f.raw;
      const open = expanded.has(raw);
      out.push({ kind: "file", key: rowKey(raw), file: f, open });
      if (!open) continue;
      const diff = diffs.get(raw);
      const note = (what: string, text: string, words = false) => out.push({ kind: "note", key: rowKey(raw, what), text, words });
      if (diff === undefined && stuck) note("ask", ASK_AGAIN);
      else if (diff === undefined || diff.state === "loading") note("loading", LOADING_DIFF);
      else if (diff.state === "failed") note("failed", diff.text, true);
      else if (diff.binary) note("binary", BINARY_NOTE);
      else {
        out.push(...diff.rows);
        if (diff.clipped || diff.truncated) note("clipped", CLIPPED_NOTE);
      }
    }
    return out;
  }, [files, expanded, diffs, stuck]);

  // While the Mac can't be reached the screen shows its last state, greyed, and takes no tap.
  const offline = hub !== "ready";
  // Commit is off offline, while an approval waits (the hub refuses a commit then), and in a
  // folder that is not a repository.
  const commitOff = offline || waiting || listing.state === "norepo";
  const renderItem = useCallback<ListRenderItem<ChangeRow>>(
    ({ item }) =>
      item.kind === "file" ? (
        <FileRow file={item.file} open={item.open} off={offline} onToggle={toggle} />
      ) : item.kind === "line" ? (
        <DiffLineRow line={item.line} />
      ) : (
        <DiffNote text={item.text} words={item.words} />
      ),
    [offline, toggle],
  );

  const s = useStyles();
  const large = useLargeText();

  const branch = listing.frame ? branchLines(listing.frame, files.length + more) : null;
  const scope = useMemo(() => (listing.frame ? commitScope(files, more) : null), [listing.frame, files, more]);
  const branchName = branch?.name ?? null;
  const branchDetail = branch?.detail ?? "";
  const footer = useMemo(
    () => (
      <View style={s.footer}>
        {more > 0 ? <Text style={s.more}>{`${more} more files on the Mac`}</Text> : null}
        <ChecksCard session={id} />
        {branchName !== null ? <BranchCard name={branchName} detail={branchDetail} /> : null}
      </View>
    ),
    [s, more, id, branchName, branchDetail],
  );
  const empty = useMemo(
    () =>
      listing.state === "norepo" ? (
        <Text style={s.empty}>{NOT_A_REPOSITORY}</Text>
      ) : listing.state === "ready" ? (
        <Text style={s.empty}>{NO_CHANGES}</Text>
      ) : listing.failed === null && !offline ? (
        <Text style={s.empty}>{LOADING}</Text>
      ) : null,
    [listing.state, listing.failed, offline, s],
  );

  if (!known) {
    // No session on any Mac: only the way back, and no link to speak of.
    return (
      <View style={[s.screen, { paddingTop: insets.top }]}>
        <ScreenHeader title="Changes" left="back" onLeft={back} />
        <Text style={s.empty}>No session</Text>
      </View>
    );
  }

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <ScreenHeader title="Changes" sub={listing.frame ? `${name} · ${changeSummary(files, more)}` : name} left="back" onLeft={back} />
      <HubBanner state={hub} announce={focused} />
      <View testID="changes-body" style={offline ? [s.body, s.greyed] : s.body}>
        {listing.failed ? (
          <StatusLine text={listing.failed.text} action={{ label: "Try again", onPress: retry, disabled: offline }} style={s.status} />
        ) : null}
        <FlashList
          testID="changes-list"
          data={items}
          extraData={offline}
          renderItem={renderItem}
          keyExtractor={keyOf}
          getItemType={typeOf}
          ListEmptyComponent={empty}
          ListFooterComponent={footer}
          refreshing={listing.pulling}
          onRefresh={pull}
          contentContainerStyle={s.list}
        />
        <View testID="changes-actions" style={[s.actions, large && s.stacked, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Commit"
            accessibilityState={{ disabled: commitOff }}
            disabled={commitOff}
            onPress={openCommit}
            style={[s.action, s.commit, large && s.whole, commitOff && s.actionOff]}
          >
            <Text style={s.commitLabel}>
              Commit
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Open PR on the desk" onPress={openPr} style={[s.action, s.pr, large && s.whole]}>
            <Text style={s.prLabel}>
              Open PR on the desk
            </Text>
          </Pressable>
        </View>
      </View>
      {sheet === "commit" ? (
        <CommitSheet
          session={id}
          initialMessage={initialMessage}
          send={send}
          scope={scope}
          blocked={offline || waiting}
          onCommitted={committed}
          onLost={relist}
          onClose={closeSheet}
        />
      ) : null}
      {sheet === "pr" ? <PrSheet onClose={closeSheet} /> : null}
    </View>
  );
}

function cardStyles(theme: Theme) {
  return StyleSheet.create({
    line: { ...type.body, color: theme.fg },
    detail: { ...type.body, color: theme.muted },
    pass: { color: theme.accent },
    fail: { color: theme.amber },
  });
}
const useCards = themed(cardStyles);

/** Checks: the session's last test run, by the heuristic in src/changes.ts. It reads the
 * session's view itself, so streamed output draws only this card. */
const ChecksCard = memo(function ChecksCard({ session }: { session: string }) {
  const c = useCards();
  const entries = useEntries(session);
  const checks = useMemo(() => lastChecks(entries), [entries]);
  return (
    <Card title="Checks" testID="checks">
      {checks ? (
        <Text style={c.line}>
          <Text style={checks.passed ? c.pass : c.fail}>{checks.passed ? "✓" : "✗"}</Text>
          {` ${checks.command}`}
        </Text>
      ) : (
        <Text style={c.detail}>{NO_TESTS}</Text>
      )}
    </Card>
  );
});

/** Branch: the branch, and how far ahead of its upstream it is or whether anything is uncommitted. */
const BranchCard = memo(function BranchCard({ name, detail }: { name: string; detail: string }) {
  const c = useCards();
  return (
    <Card title="Branch" testID="branch">
      <Text style={c.line}>{name}</Text>
      <Text style={c.detail}>{detail}</Text>
    </Card>
  );
});
