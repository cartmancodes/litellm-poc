import { useLayoutEffect, useState, type ReactNode } from "react";
import { PanResponder, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { openDrawer, useDrawerEnabled, useDrawerOpen, useEdgeBottom } from "../drawer";
import { CLAIM_DRAG, horizontal } from "./Drawer";

/** The strip at the screen's left edge that a swipe starts from. */
export const EDGE_WIDTH = 18;
/** How far a drag from the edge opens the drawer. */
export const OPEN_DRAG = 30;
/** The edge strip leaves the header and the prompt line alone: it starts this far under the safe
 * area's top, and ends at the prompt line's measured top or, unmeasured, this far over the safe
 * area's bottom. */
const EDGE_TOP = 56;
export const EDGE_BOTTOM = 120;

/** Where the edge strip ends, in window points: the prompt line's top when a screen measured it,
 * else `EDGE_BOTTOM` over the safe area at the bottom of a window `height` tall. */
export const edgeBottom = (height: number, insetBottom: number, measured: number | null): number =>
  measured ?? height - insetBottom - EDGE_BOTTOM;

/** A touch start that is in no gutter. */
const NOWHERE = Number.POSITIVE_INFINITY;

/** What the edge swipe's responder reads: where the gutter is, and where the touch came down. A
 * plain object the render never reads (only the responder does), moved by `place`. */
function makeZone() {
  const zone = {
    enabled: false,
    top: 0,
    bottom: 0,
    x: NOWHERE,
    y: NOWHERE,
    dx: 0,
    dy: 0,
    place(enabled: boolean, top: number, bottom: number) {
      zone.enabled = enabled;
      zone.top = top;
      zone.bottom = bottom;
    },
    /** The touch is over: where it began says nothing of the next one. */
    forget() {
      zone.x = NOWHERE;
      zone.y = NOWHERE;
      zone.dx = 0;
      zone.dy = 0;
    },
  };
  return zone;
}

/**
 * Wraps the screens, so the drawer can take a swipe from the left edge. It claims nothing on touch
 * start, so a tap or a scroll that begins in the 18 pt gutter reaches the screen as usual; it takes a
 * touch only once it is a rightward drag, at least twice as wide as tall, that began in the gutter
 * (below the header, above the prompt line). Past 30 pt that opens the drawer; a vertical drag never does.
 * Where the drawer is off (Pair, New session) or already open it takes nothing.
 * While the drawer is open the screens under it are hidden from a screen reader on Android too (the
 * drawer is modal on iOS).
 * On Android with gesture navigation the system's back gesture owns the left edge, so this swipe
 * never starts there; with button navigation it works. The ☰ button opens the drawer everywhere.
 * Taking the edge back would need native code (a gesture-exclusion area, which Android caps at
 * 200 dp per edge).
 */
export function DrawerHost({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const open = useDrawerOpen();
  // Read by the responder, which is made once.
  const [zone] = useState(makeZone);
  const enabled = useDrawerEnabled() && !open;
  const measured = useEdgeBottom();
  const top = insets.top + EDGE_TOP;
  const bottom = edgeBottom(height, insets.bottom, measured);
  useLayoutEffect(() => {
    zone.place(enabled, top, bottom);
  }, [zone, enabled, top, bottom]);
  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponderCapture: (event) => {
        zone.x = event.nativeEvent.pageX;
        zone.y = event.nativeEvent.pageY;
        return false;
      },
      onMoveShouldSetPanResponder: (_event, g) => {
        if (!zone.enabled || zone.x > EDGE_WIDTH || zone.y < zone.top || zone.y > zone.bottom) return false;
        if (g.dx < CLAIM_DRAG || !horizontal(g.dx, g.dy)) return false;
        // A fast drag can pass the distance in its first move: it opens at once.
        if (g.dx > OPEN_DRAG) {
          openDrawer();
          return false;
        }
        zone.dx = g.dx;
        zone.dy = g.dy;
        return true;
      },
      onPanResponderMove: (_event, g) => {
        const dx = zone.dx + g.dx;
        const dy = zone.dy + g.dy;
        if (dx > OPEN_DRAG && horizontal(dx, dy)) openDrawer();
      },
      onPanResponderRelease: zone.forget,
      onPanResponderTerminate: zone.forget,
    }),
  );
  return (
    <View testID="drawer-host" importantForAccessibility={open ? "no-hide-descendants" : "auto"} {...pan.panHandlers} style={HOST}>
      {children}
    </View>
  );
}

const HOST = { flex: 1 } as const;
