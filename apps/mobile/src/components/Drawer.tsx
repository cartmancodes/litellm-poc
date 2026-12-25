import { FlashList, type ListRenderItem } from "@shopify/flash-list";
import { useNavigationContainerRef, usePathname, useRouter } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { AccessibilityInfo, Animated, BackHandler, Keyboard, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { closeDrawer, useDrawerOpen } from "../drawer";
import { tickAgo, useAgoClock } from "../agoClock";
import { useMacNames } from "../fleet";
import { isolateName } from "../macs";
import { drawerList, drawerSub, type DrawerItem } from "../inbox";
import { isSessionPath, openSession } from "../navigation";
import { useLinkState, useSessions } from "../store";
import { CHROME_SCALE, dark, scrim, spacing, themed, type, type Theme } from "../theme";
import { MacHeader, MacRow, NOT_SELECTED, SELECTED, SessionRow, rowStyle, useRowStyles } from "./DrawerRows";

/** The drawer's width, and how long it takes to open or close. */
export const DRAWER_WIDTH = 304;
export const DRAWER_MS = 180;
/** How far a drag left closes the drawer. */
export const CLOSE_DRAG = 40;
/** The scrim's opacity once open. */
const SCRIM = 0.6;
/** A drag this long, and mostly horizontal, is the drawer's to take: from its children as it
 * closes, from the screens at the edge as it opens (`DrawerHost`). */
export const CLAIM_DRAG = 8;
/** Dark ink in both themes: the badge's text. */
const INK = dark.bg;

/** Whether a drag of `dx` across and `dy` down is horizontal: at least twice as wide as tall. */
export const horizontal = (dx: number, dy: number): boolean => Math.abs(dx) >= 2 * Math.abs(dy);

function makeSheet(theme: Theme) {
  return StyleSheet.create({
    panel: {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      width: DRAWER_WIDTH,
      backgroundColor: theme.panel,
      borderRightWidth: 1,
      borderRightColor: theme.edge,
    },
    head: { flexDirection: "row", alignItems: "center", paddingLeft: 20, paddingRight: spacing.md, paddingBottom: spacing.md },
    headText: { flex: 1 },
    title: { ...type.body, color: theme.accent, fontWeight: "700" },
    sub: { ...type.label, color: theme.muted },
    plus: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: theme.edge, borderRadius: 22 },
    plusText: { fontSize: 20, lineHeight: 24, fontFamily: type.body.fontFamily, color: theme.fg },
    badge: { minWidth: 24, minHeight: 24, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: theme.amber },
    badgeText: { ...type.label, color: INK, fontWeight: "700" },
    group: { ...type.label, color: theme.muted, paddingHorizontal: 20, paddingBottom: 4 },
    list: { flex: 1, minHeight: 0 },
    listContent: { paddingTop: 20, paddingBottom: 20 },
    foot: { borderTopWidth: 1, borderTopColor: theme.edge, paddingTop: spacing.sm },
  });
}
const useStyles = themed(makeSheet);

const keyOf = (item: DrawerItem): string => item.id;
const typeOf = (item: DrawerItem): string => item.kind;
/** Drawn from its top, like the Inbox: FlashList 2's default kept the first visible row in place,
 * so a session that came above it was scrolled over the list's top edge. */
const FROM_THE_TOP = { disabled: true } as const;

/**
 * The side drawer: the Inbox, the Mac's sessions and Settings. Mounted once, over the stack, in
 * app/_layout.tsx. It opens from the ☰ buttons or a swipe from the edge (`DrawerHost`), and closes
 * on a tap on the scrim, a drag left, or Android back. Its open state is `src/drawer.ts`, which the
 * screens under it read: nothing there answers an approval while it is up.
 *
 * This component reads that state, holds whether the panel is still mounted (it stays while it
 * slides out), and follows from launch whether the phone reduces motion. The panel, which reads
 * the sessions, the Macs and the route, is drawn only while it is up, and while it slides out: a
 * shut drawer draws nothing when they change.
 */
export function Drawer() {
  const open = useDrawerOpen();
  // Stays mounted while it slides out.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const [reduce, setReduce] = useState(false);
  // Known from launch, not from the first open: the first slide is already the right one.
  useEffect(() => {
    let live = true;
    void Promise.resolve(AccessibilityInfo.isReduceMotionEnabled()).then((on) => {
      if (live && on === true) setReduce(true);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => {
      live = false;
      subscription?.remove();
    };
  }, []);
  const gone = useCallback(() => setMounted(false), []);
  return mounted ? <DrawerPanel open={open} reduce={reduce} onGone={gone} /> : null;
}

/** The drawer while it is up: it slides in, and out again before `onGone`. */
function DrawerPanel(p: { open: boolean; reduce: boolean; onGone: () => void }) {
  const { open, reduce, onGone } = p;
  const s = useStyles();
  const r = useRowStyles();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const nav = useNavigationContainerRef();
  const pathname = usePathname();
  const sessions = useSessions();
  // The paired Macs' names: with several, the sessions are grouped under a header per Mac, and
  // each header and row reads its own Mac's link. With one, the drawer reads it (as it always has).
  const names = useMacNames();
  const several = names.size > 1;
  const only = several ? "" : (names.keys().next().value ?? "");
  const hub = useLinkState(only);
  const online = !several && hub === "ready";
  const mac = names.get(only) ?? "Mac";

  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const slide = Animated.timing(progress, { toValue: open ? 1 : 0, duration: reduce ? 0 : DRAWER_MS, useNativeDriver: true });
    slide.start(({ finished }) => {
      if (finished && !open) onGone();
    });
    return () => slide.stop();
  }, [open, reduce, progress, onGone]);

  // Opening puts the keyboard away (a Conversation's prompt line may have it up): the keyboard
  // would cover the drawer's last rows, Settings among them.
  useEffect(() => {
    if (open) Keyboard.dismiss();
  }, [open]);

  // Android back closes it before it goes anywhere else.
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      closeDrawer();
      return true;
    });
    return () => subscription.remove();
  }, [open]);

  // A drag left on the drawer, once it is clearly horizontal, is the drawer's, not its list's.
  // `lead` is what the drag had covered when the drawer took it; the responder counts from there.
  const [pan] = useState(() => {
    const lead = { dx: 0, dy: 0 };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, g) => {
        if (g.dx > -CLAIM_DRAG || !horizontal(g.dx, g.dy)) return false;
        // A fast drag can pass the distance in its first move: it closes at once.
        if (g.dx < -CLOSE_DRAG) {
          closeDrawer();
          return false;
        }
        lead.dx = g.dx;
        lead.dy = g.dy;
        return true;
      },
      onPanResponderMove: (_event, g) => {
        const dx = lead.dx + g.dx;
        const dy = lead.dy + g.dy;
        if (dx < -CLOSE_DRAG && horizontal(dx, dy)) closeDrawer();
      },
    });
  });

  // The clock the "ago" texts count from, the Inbox's (so the drawer reuses its lists): read
  // afresh each time it opens, before it is drawn, then every 30 s while it is up (nothing is drawn
  // while it is shut).
  const clock = useAgoClock();
  useLayoutEffect(() => {
    if (open) tickAgo();
  }, [open]);
  const list = useMemo(() => drawerList(sessions, clock, several ? names : undefined, mac), [sessions, clock, several, names, mac]);
  const { items } = list;

  const goInbox = useCallback(() => {
    closeDrawer();
    if (pathname !== "/") router.navigate("/");
  }, [pathname, router]);
  const goSettings = useCallback(() => {
    closeDrawer();
    if (pathname !== "/settings") router.navigate("/settings");
  }, [pathname, router]);
  const goNew = useCallback(() => {
    closeDrawer();
    router.push("/new");
  }, [router]);
  const goSession = useCallback(
    (id: string) => {
      closeDrawer();
      // One copy of each conversation: back to it when it is in the stack, in place of another.
      openSession(router, nav.getRootState(), pathname, id);
    },
    [pathname, router, nav],
  );

  const renderItem = useCallback<ListRenderItem<DrawerItem>>(
    ({ item }) =>
      item.kind === "mac" ? (
        <MacHeader mac={item.mac} />
      ) : several ? (
        <MacRow row={item} selected={isSessionPath(pathname, item.id)} onOpen={goSession} />
      ) : (
        <SessionRow row={item} selected={isSessionPath(pathname, item.id)} online={online} onOpen={goSession} />
      ),
    [pathname, online, several, goSession],
  );

  const place = useMemo(
    () => ({ paddingTop: insets.top + spacing.md, paddingBottom: Math.max(insets.bottom, spacing.lg) }),
    [insets.top, insets.bottom],
  );
  const slide = useMemo(() => ({ transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-DRAWER_WIDTH, 0] }) }] }), [progress]);
  const fade = useMemo(() => ({ opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0, SCRIM] }) }), [progress]);

  const header = useMemo(
    () =>
      // With several Macs each has its own header in the list.
      several ? null : (
        <Text style={s.group}>
          <Text style={online ? r.accent : r.muted}>{online ? "●" : "○"}</Text>
          {` ${isolateName(mac)} · ${online ? "online" : "offline"}`}
        </Text>
      ),
    [s, r, online, mac, several],
  );

  const selectedInbox = pathname === "/";
  const selectedSettings = pathname === "/settings";
  return (
    <View pointerEvents="box-none" accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <Animated.View testID="drawer-scrim" style={[StyleSheet.absoluteFill, SCRIM_BOX, fade]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close menu" onPress={closeDrawer} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View testID="drawer" onAccessibilityEscape={closeDrawer} {...pan.panHandlers} style={[s.panel, place, slide]}>
        <View style={s.head}>
          <View style={s.headText}>
            <Text style={s.title}>Octet</Text>
            <Text style={s.sub}>{drawerSub(list.needs, list.running)}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="New session" onPress={goNew} style={s.plus}>
            {/* A glyph in a 44 pt circle: capped to stay in it. */}
            <Text maxFontSizeMultiplier={CHROME_SCALE} style={s.plusText}>
              +
            </Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={list.needs > 0 ? `Inbox, ${list.needs} need you` : "Inbox"}
          accessibilityState={selectedInbox ? SELECTED : NOT_SELECTED}
          onPress={goInbox}
          style={rowStyle(r, selectedInbox)}
        >
          <Text style={[r.name, selectedInbox ? r.accent : r.fg]}>Inbox</Text>
          {list.needs > 0 ? (
            <View testID="drawer-badge" style={s.badge}>
              <Text style={s.badgeText}>{String(list.needs)}</Text>
            </View>
          ) : null}
        </Pressable>
        <View style={s.list}>
          <FlashList
            data={items}
            extraData={pathname}
            renderItem={renderItem}
            keyExtractor={keyOf}
            getItemType={typeOf}
            ListHeaderComponent={header}
            contentContainerStyle={s.listContent}
            maintainVisibleContentPosition={FROM_THE_TOP}
          />
        </View>
        <View style={s.foot}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            accessibilityState={selectedSettings ? SELECTED : NOT_SELECTED}
            onPress={goSettings}
            style={rowStyle(r, selectedSettings)}
          >
            <Text style={[r.name, selectedSettings ? r.accent : r.fg]}>Settings</Text>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

const SCRIM_BOX = { backgroundColor: scrim.backgroundColor } as const;
