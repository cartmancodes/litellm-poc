import { memo, useCallback, useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";

import { onMenuRequest } from "../convoMenu";
import { openDrawer } from "../drawer";
import type { Phase } from "../protocol";
import { headEngine, headLine } from "../conversationWords";
import { clipLabel, sessionName } from "../sessionWords";
import { useCatalog, useSessionHead } from "../store";
import { cycleTextSize } from "../textSize";
import { CHROME_SCALE, spacing, themed, type, type Theme } from "../theme";
import { Button } from "../ui";
import { ModelModeMenu } from "./ModelModeMenu";
import { SessionInfoSheet } from "./SessionInfoSheet";
import { useLatest } from "../hooks/useLatest";
import type { Send } from "../send";

/** The header's least height under the safe area; a large text size grows it. */
export const HEADER_HEIGHT = 44;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    bar: { minHeight: HEADER_HEIGHT, flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.sm },
    title: { flex: 1, minHeight: HEADER_HEIGHT, alignItems: "center", justifyContent: "center" },
    name: { ...type.body, color: theme.fg },
    bold: { fontWeight: "700" },
    caret: { color: theme.muted },
    sub: { ...type.label, lineHeight: 14, color: theme.muted },
    glyph: { width: 44, minWidth: 44, height: HEADER_HEIGHT, minHeight: HEADER_HEIGHT, alignItems: "center", justifyContent: "center" },
    aa: { ...type.body, color: theme.accent },
    more: { ...type.body, color: theme.fg },
  });
}
const useStyles = themed(makeStyles);

interface ConvoHeaderProps {
  session: string;
  /** Must be stable. */
  send: Send;
  /** The safe area above the header. */
  top: number;
  /** The session takes commands: the ▾ menu is offered. */
  live: boolean;
  /** The Mac can't be reached: the menu's choices are off. */
  offline: boolean;
  /** The session has an approval waiting. */
  approval: boolean;
  /** Where the session's connection is: End is offered when it is idle. */
  phase?: Phase;
  /** The screen is in front: only then does the prompt line's `/model` open its menu, so a copy
   * of the conversation behind another screen never does. */
  focused: boolean;
  /** Told when the menu or the info sheet opens and closes: what is under them must not be
   * answered meanwhile. Must be stable. */
  onCovered: (covered: boolean) => void;
  /** ⋯ was pressed: open the Usage screen. Must be stable. */
  onUsage: () => void;
  /** Session info's "Changes ›" was pressed: open the Changes screen. Must be stable. */
  onChanges: () => void;
}

/**
 * The Conversation's header: ☰ (the drawer), the session's name ▾ with "model · mode" under it
 * (the model and mode menu, which also opens Session info), Aa (the transcript's text size) and ⋯
 * (the Usage screen). It reads only
 * the session's listed name, engine, model and mode and its catalog, so streamed output never
 * draws it again; Aa changes the size without reading it, so the header does not draw again for
 * that either.
 */
export const ConvoHeader = memo(function ConvoHeader({
  session,
  send,
  top,
  live,
  offline,
  approval,
  phase,
  focused,
  onCovered,
  onUsage,
  onChanges,
}: ConvoHeaderProps) {
  const s = useStyles();
  const head = useSessionHead(session);
  const catalog = useCatalog(session);

  // The title outlives the session's place in the list.
  const [workspace, setWorkspace] = useState(head.workspace);
  if (head.workspace !== undefined && head.workspace !== workspace) setWorkspace(head.workspace);
  const title = sessionName(workspace);
  const line = headLine(catalog, head);

  const [menu, setMenu] = useState(false);
  // The menu is leaving for the Session info sheet, which opens once its Modal has gone.
  const [toInfo, setToInfo] = useState(false);
  const [info, setInfo] = useState(false);
  // A session that stops taking commands takes its menu with it (and any Face ID still up).
  if (!live && (menu || toInfo)) {
    setMenu(false);
    setToInfo(false);
  }
  useEffect(() => onCovered(menu || toInfo || info), [menu, toInfo, info, onCovered]);

  const toggleMenu = useCallback(() => {
    if (!live) return;
    setToInfo(false);
    setMenu((open) => !open);
  }, [live]);
  // The prompt line's /model opens the menu, on the screen in front only (a session that takes
  // no commands has none: the check above closes it again). Not over Session info: iOS shows one
  // Modal at a time.
  const infoUp = useLatest(info);
  useEffect(() => {
    if (!focused) return;
    return onMenuRequest(session, () => {
      if (infoUp.current) return;
      setToInfo(false);
      setMenu(true);
    });
  }, [session, focused, infoUp]);
  const closeMenu = useCallback(() => setMenu(false), []);
  const menuToInfo = useCallback(() => {
    setMenu(false);
    setToInfo(true);
  }, []);
  const menuGone = useCallback(() => {
    setToInfo(false);
    setInfo(true);
  }, []);

  const hideInfo = useCallback(() => setInfo(false), []);
  // The menu opens under the header, which a large text size makes taller than its least.
  const [barHeight, setBarHeight] = useState(HEADER_HEIGHT);
  const onBarLayout = useCallback((e: LayoutChangeEvent) => setBarHeight(e.nativeEvent.layout.height), []);

  return (
    <View style={{ paddingTop: top }}>
      <View testID="convo-bar" style={s.bar} onLayout={onBarLayout}>
        <Button label="☰" accessibilityLabel="Menu" variant="bare" maxFontSizeMultiplier={CHROME_SCALE} onPress={openDrawer} />
        <Pressable
          testID="convo-title"
          accessibilityRole="button"
          accessibilityLabel={`${clipLabel(title)}, ${clipLabel(line)}`}
          accessibilityHint={live ? "Changes the model and mode" : undefined}
          accessibilityState={live ? { expanded: menu } : { disabled: true }}
          disabled={!live}
          onPress={toggleMenu}
          style={s.title}
        >
          <Text numberOfLines={1} style={s.name}>
            <Text style={s.bold}>{title}</Text>
            {live ? <Text style={s.caret}>{menu ? " ▴" : " ▾"}</Text> : null}
          </Text>
          <Text numberOfLines={1} style={s.sub}>
            {line}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Text size" onPress={cycleSize} style={s.glyph}>
          <Text maxFontSizeMultiplier={CHROME_SCALE} style={s.aa}>
            Aa
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Usage" onPress={onUsage} style={s.glyph}>
          <Text maxFontSizeMultiplier={CHROME_SCALE} style={s.more}>
            ⋯
          </Text>
        </Pressable>
      </View>
      {live && (menu || toInfo) ? (
        <ModelModeMenu
          session={session}
          engine={headEngine(catalog, head)}
          catalog={catalog}
          send={send}
          offline={offline}
          approval={approval}
          top={top + barHeight}
          visible={menu}
          onDismissed={menuGone}
          onClose={closeMenu}
          onInfo={menuToInfo}
        />
      ) : null}
      <SessionInfoSheet
        open={info}
        session={session}
        send={send}
        catalog={catalog}
        head={head}
        workspace={workspace}
        live={live}
        phase={phase}
        offline={offline}
        onClose={hideInfo}
        onChanges={onChanges}
      />
    </View>
  );
});

/** Aa: the next text size, said aloud (the button's label stays, so the header does not draw again). */
function cycleSize() {
  const size = cycleTextSize();
  AccessibilityInfo.announceForAccessibility?.(`Text size ${size}`);
}
