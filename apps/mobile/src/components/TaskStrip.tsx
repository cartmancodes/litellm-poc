import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";

import type { SessionState } from "../model/session";
import { goalTurns, queueWords, queuedCount } from "../conversationWords";
import { spacing, themed, type, useLargeText, type Theme } from "../theme";

interface TaskStripProps {
  /** The terminal UI's state: goal, NOW and queue. */
  state: SessionState | null;
  /** The NOW line, else the phase in words. */
  now: string;
  /** The list's goal line, for a session whose state has not come yet. */
  goal: string | null;
  /** Unfolded. Folded at first; the screen keeps the choice for every session, for the app run. */
  open: boolean;
  /** Called with the new open state. Must be stable. */
  onOpen: (open: boolean) => void;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    strip: {
      backgroundColor: theme.panel,
      borderBottomColor: theme.edge,
      borderBottomWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: spacing.lg,
    },
    toggle: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: spacing.sm },
    title: { ...type.caption, fontWeight: "700", color: theme.fg },
    summary: { ...type.mono, color: theme.fg, flex: 1 },
    count: { ...type.caption, color: theme.muted },
    body: { paddingBottom: spacing.md, gap: 2 },
    section: { ...type.caption, color: theme.muted, marginTop: spacing.xs },
    text: { ...type.body, color: theme.fg },
    mono: { ...type.mono, color: theme.fg },
    muted: { ...type.caption, color: theme.muted },
  });
}
const useStyles = themed(makeStyles);

const EXPANDED = { expanded: true } as const;
const COLLAPSED = { expanded: false } as const;

/** The terminal UI's Task card: the goal and its turns, what is happening now, and the queue.
 * A tap on its head folds it to one line (NOW and the queue's count). Hub strings are text.
 * Folded it is one line at every text size: it sits over every session, and at a large size more
 * lines took the room an approval and the key bar need with the keyboard up. Unfolded, at a large
 * size, NOW takes all the lines it needs, and on a short screen the body scrolls so the prompt line
 * and the key bar stay in sight. Folded, a screen reader hears NOW as the button's value. */
export const TaskStrip = memo(function TaskStrip({ state, now, goal: listedGoal, open, onOpen }: TaskStripProps) {
  const s = useStyles();
  const toggle = useCallback(() => onOpen(!open), [onOpen, open]);
  const queue = useMemo(() => queueWords(state), [state]);
  const goal = state?.goal ?? null;
  const count = queuedCount(queue.count);
  const label = ["Task", open ? "hide details" : "show details", count].filter((x) => x !== "").join(", ");
  const large = useLargeText();
  // Unfolded at a large text size the strip gives way on a short screen (the keyboard up, an
  // approval and the key bar under it), down to its head, which is measured: its body scrolls.
  // Yoga shrinks a box past what it holds, so the head's height is its floor.
  const [head, setHead] = useState(44);
  const onHead = useCallback((e: LayoutChangeEvent) => setHead(e.nativeEvent.layout.height), []);
  const gives = open && large;
  return (
    <View testID="task-strip" style={gives ? [s.strip, styles.gives, { minHeight: head + StyleSheet.hairlineWidth }] : s.strip}>
      <Pressable
        onLayout={onHead}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={open ? EXPANDED : COLLAPSED}
        accessibilityValue={open ? undefined : { text: now }}
        onPress={toggle}
        style={s.toggle}
      >
        <Text style={s.title}>{open ? "▾ TASK" : "▸ TASK"}</Text>
        {open ? (
          <Text style={[s.count, styles.end]}>{count}</Text>
        ) : (
          <Text numberOfLines={1} style={s.summary}>
            {count === "" ? now : `${now} · ${count}`}
          </Text>
        )}
      </Pressable>
      {open ? (
        <Body scrolls={gives} style={s.body}>
          <Text style={s.section}>GOAL</Text>
          {goal ? (
            <>
              <Text numberOfLines={4} style={s.text}>
                {goal.objective}
              </Text>
              <Text style={s.muted}>{goalTurns(goal)}</Text>
            </>
          ) : listedGoal ? (
            <Text numberOfLines={4} style={s.text}>
              {listedGoal}
            </Text>
          ) : (
            <Text style={s.muted}>No goal</Text>
          )}
          <Text style={s.section}>NOW</Text>
          <Text numberOfLines={large ? undefined : 2} style={s.mono}>
            {now}
          </Text>
          <Text style={s.section}>QUEUED</Text>
          {queue.count === 0 ? <Text style={s.muted}>Nothing queued</Text> : null}
          {queue.lines.map((line, i) => (
            <Text key={i} numberOfLines={1} style={s.text}>
              {line}
            </Text>
          ))}
          {queue.more > 0 ? <Text style={s.muted}>{`+${queue.more} more`}</Text> : null}
        </Body>
      ) : null}
    </View>
  );
});

/** The unfolded strip's body: a scroll inside the strip that gives way, or as tall as it is. */
function Body({ scrolls, style, children }: { scrolls: boolean; style: object; children: ReactNode }) {
  return scrolls ? (
    <ScrollView testID="task-body" style={styles.scroll} contentContainerStyle={style} alwaysBounceVertical={false}>
      {children}
    </ScrollView>
  ) : (
    <View style={style}>{children}</View>
  );
}

const styles = StyleSheet.create({ end: { marginLeft: "auto" }, gives: { flexShrink: 1 }, scroll: { flexGrow: 0, flexShrink: 1 } });
