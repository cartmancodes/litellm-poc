import { useLocalSearchParams } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FreshConfirm } from "../src/components/CommandSheet";
import { useDeskCommand } from "../src/deskCommand";
import { useGoBack } from "../src/hooks/useGoBack";
import { rawOf } from "../src/macs";
import { field } from "../src/model/text";
import type { SessionInfo } from "../src/protocol";
import { useSend } from "../src/send";
import { engineModel, shortId } from "../src/conversationWords";
import { useLastWorkspace, usePushOnce, useSessionKey, useWatchSession } from "../src/sessionLifecycle";
import { sessionName } from "../src/sessionWords";
import {
  useCatalog,
  useLinkState,
  useJournals,
  useSessionHead,
  useSessionInfo,
  useSessionStatus,
  useSessionUsage,
  useTurns,
  useUsageRows,
} from "../src/store";
import { dim, layout, radius, spacing, themed, type, useLargeText, type Theme } from "../src/theme";
import { Card, ScreenHeader, StatusLine } from "../src/ui";
import { useInboxWhenUnpaired } from "../src/unpair";

/** Said for USAGE, and for Today, when no session has reported any. */
const NO_USAGE = "No usage reported yet";
/** The most characters of a workspace the route can carry. */
const ROUTE_CHARS = 512;
/** Said for WORKSPACE when the session is not in the list and the route did not say. */
const NOT_LISTED = "Not listed";
/** Said for JOURNAL before the hub has listed one. */
const NO_JOURNAL = "None yet";

/** Today's lines: the sessions that report usage, the most recently active first. A session with
 * no recorded activity goes last; ties keep the list's order. */
function byActivity(rows: readonly SessionInfo[]): SessionInfo[] {
  return rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => (b.row.last_activity ?? -Infinity) - (a.row.last_activity ?? -Infinity) || a.at - b.at)
    .map((x) => x.row);
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.bg },
    body: { gap: spacing.xl, paddingHorizontal: layout.side, paddingVertical: spacing.lg },
    // A key and its value side by side; once a large text size leaves the value less than its
    // 160 pt beside the key, the value goes under it.
    row: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.sm },
    label: { ...type.body, minWidth: 96, flexShrink: 0, color: theme.muted },
    value: { ...type.body, flexBasis: 0, flexGrow: 1, minWidth: 160, color: theme.fg },
    line: { ...type.body, color: theme.fg },
    lineUsage: { ...type.body, color: theme.muted },
    status: { paddingHorizontal: layout.side, paddingTop: spacing.md },
    buttons: { gap: spacing.sm, paddingHorizontal: layout.side, paddingTop: spacing.md },
    // The actions inside the page's padding, which they bring themselves.
    inScroll: { marginHorizontal: -layout.side },
    // At least 52 pt, and as tall as its words: the command goes under the name when both do not fit.
    action: {
      minHeight: 52,
      flexDirection: "row",
      flexWrap: "wrap",
      alignContent: "center",
      alignItems: "center",
      justifyContent: "space-between",
      columnGap: spacing.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
      borderWidth: 1,
      borderRadius: radius.card,
      borderColor: theme.edge,
    },
    off: { opacity: dim.off },
    actionName: { ...type.body, color: theme.fg },
    actionCmd: { ...type.body, color: theme.muted },
  });
}
const useStyles = themed(makeStyles);

/**
 * Usage, opened from ⋯ in a conversation (`/usage?id=<session>`): this session's engine, latest
 * usage line, turns and newest journal; Changes ›; every session's usage line for today; and
 * Export journal and Fresh context, which are the desk's /export and /new. It shows what the
 * phone holds of the session (the conversation, behind it, is not streaming meanwhile). There is no context bar:
 * the desk reports no context size. Everything the hub sent is drawn as plain text.
 */
export default function Usage() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ workspace?: string | string[] }>();
  // The key names the Mac the session is on: its link and its commands.
  const { id, macId } = useSessionKey();
  const routed = typeof params.workspace === "string" ? field(params.workspace, ROUTE_CHARS) : "";
  const info = useSessionInfo(id);
  const head = useSessionHead(id);
  // Its Mac unpaired: back to the Inbox.
  useInboxWhenUnpaired(id);

  // The session streams while this screen is in front, as it does for the Conversation under it:
  // USAGE and TURNS are live. An ended session has nothing more to stream. Navigation blurs the
  // Conversation before this screen focuses, so opening it is one unsubscribe and one resubscribe
  // (a cursor resume, not a replay); `watch` counts holds so that the other order would not drop
  // the stream either. Changes opens once however fast its row is tapped; back in front, again.
  useWatchSession(id, { listedOnly: true });
  const { push: pushOnce } = usePushOnce();

  // The workspace outlives the session's place in the list; the route (from the Conversation) gives
  // it when the row is already gone.
  const workspace = useLastWorkspace(id, routed);
  const catalog = useCatalog(id);
  const status = useSessionStatus(id);
  const usage = useSessionUsage(id);
  const turns = useTurns(id);
  const journals = useJournals(id);
  const rows = useUsageRows();
  // A route id that is not a key names no session: no link of its own, and never another Mac's.
  const hub = useLinkState(macId ?? "");

  const send = useSend(id);
  const desk = useDeskCommand(id, send);
  const { run, busy } = desk;
  const [asking, setAsking] = useState(false);

  const back = useGoBack();
  const openChanges = useCallback(() => {
    pushOnce({ pathname: "/changes", params: { id } });
  }, [pushOnce, id]);
  const exportJournal = useCallback(() => void run("export"), [run]);
  const askFresh = useCallback(() => setAsking(true), []);
  const cancelFresh = useCallback(() => setAsking(false), []);
  // The new conversation is the hub's replay of the new journal: back in the conversation it shows.
  const startFresh = useCallback(() => {
    setAsking(false);
    run("new", back);
  }, [run, back]);

  // This session's line is the view's latest usage, which is newer than its row's.
  const today = useMemo(() => {
    const list = info && usage !== null && !rows.some((r) => r.id === info.id) ? [...rows, info] : rows;
    return byActivity(list).map((row) => ({ row, usage: row.id === id ? (usage ?? row.usage ?? "") : (row.usage ?? "") }));
  }, [rows, info, usage, id]);
  const s = useStyles();

  // No id, or one that is not a key: no session on any Mac.
  const known = macId !== null;
  // The Mac must be reachable, and the session listed and taking commands.
  const live = info !== undefined && !status.ended && status.failed === null;
  const off = hub !== "ready" || !live || busy || asking;
  const journal = journals[journals.length - 1];
  // At a large text size the two actions take most of the screen: they scroll with the page.
  const large = useLargeText();
  const actions = (
    <>
      {desk.failed ? <StatusLine text={desk.failed.text} style={s.status} /> : null}
      <View style={[s.buttons, { paddingBottom: Math.max(insets.bottom, spacing.xl) }]}>
        <ActionRow name="Export journal" command="/export" off={off} onPress={exportJournal} />
        <ActionRow name="Fresh context" command="/new" off={off} onPress={askFresh} />
      </View>
    </>
  );

  return (
    <View style={[s.screen, { paddingTop: insets.top }]}>
      <ScreenHeader title="Usage" sub={known ? `${sessionName(workspace)} · ${shortId(id)}` : undefined} left="back" onLeft={back} />
      {known ? (
        <>
          {/* A deliberate exception to "lists are FlashList": the page is a few cards, and Today holds at
              most 200 rows (the store's cap on listed sessions), each a short memoised line. */}
          <ScrollView testID="usage-scroll" contentContainerStyle={s.body}>
            <Card title="This session" testID="this-session">
              <View style={s.row}>
                <Text style={s.label}>SESSION</Text>
                <Text selectable style={s.value}>
                  {rawOf(id) ?? id}
                </Text>
              </View>
              <View style={s.row}>
                <Text style={s.label}>WORKSPACE</Text>
                <Text selectable style={s.value}>
                  {workspace ?? NOT_LISTED}
                </Text>
              </View>
              <View style={s.row}>
                <Text style={s.label}>ENGINE</Text>
                <Text style={s.value}>{engineModel(catalog, head)}</Text>
              </View>
              <View style={s.row}>
                <Text style={s.label}>USAGE</Text>
                <Text style={s.value}>{usage ?? NO_USAGE}</Text>
              </View>
              <View style={s.row}>
                <Text style={s.label}>TURNS</Text>
                <Text style={s.value}>{String(turns)}</Text>
              </View>
              <View style={s.row}>
                <Text style={s.label}>JOURNAL</Text>
                <Text style={s.value}>{journal ?? NO_JOURNAL}</Text>
              </View>
            </Card>
            <Pressable accessibilityRole="button" accessibilityLabel="Changes" onPress={openChanges} style={s.action}>
              <Text style={s.actionName}>Changes ›</Text>
            </Pressable>
            <Card title="Today" testID="today">
              {today.length === 0 ? <Text style={s.lineUsage}>{NO_USAGE}</Text> : null}
              {today.map(({ row, usage: line }) => (
                <UsageLine key={row.id} name={sessionName(row.workspace)} usage={line} />
              ))}
            </Card>
            {large ? <View style={s.inScroll}>{actions}</View> : null}
          </ScrollView>
          {large ? null : actions}
          {asking ? <FreshConfirm offline={hub !== "ready"} onStart={startFresh} onCancel={cancelFresh} /> : null}
        </>
      ) : (
        <Text style={[s.body, s.lineUsage]}>No session</Text>
      )}
    </View>
  );
}

/** One of Today's lines: "<name> <usage>". */
const UsageLine = memo(function UsageLine({ name, usage }: { name: string; usage: string }) {
  const s = useStyles();
  return (
    <Text testID="today-line" style={s.line}>
      {name}
      <Text style={s.lineUsage}>{` ${usage}`}</Text>
    </Text>
  );
});

/** A full-width action: its name, and the desk command it runs, muted. */
const ActionRow = memo(function ActionRow({ name, command, off, onPress }: { name: string; command: string; off: boolean; onPress: () => void }) {
  const s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} ${command}`}
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={onPress}
      style={off ? [s.action, s.off] : s.action}
    >
      <Text style={s.actionName}>{name}</Text>
      <Text style={s.actionCmd}>{command}</Text>
    </Pressable>
  );
});
