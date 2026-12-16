// Where a notification tap and the Island's Allow land. The shell calls `useIncoming` once; the
// screens never see a tap or an approve link, only the route it opens.
import { useNavigationContainerRef, usePathname, useRouter } from "expo-router";
import { useEffect, useRef } from "react";

import type { Fleet, HubStatus } from "./fleet/fleet";
import { useLatest } from "./hooks/useLatest";
import type { Tap } from "./macs";
import { openSession, parseApproveLink, watchApproveLinks } from "./navigation";
import { watchTaps } from "./notifications";

/** What comes in from outside the app: a tap on a notification, or an approve link
 * (`octet://approve/...`) the system opened. */
export type Incoming = { kind: "tap"; tap: Tap } | { kind: "approve"; url: string };

/** What waits for the gate: the newest of each kind. */
type Waiting = Partial<Record<Incoming["kind"], Incoming>>;

/** The order what waited is handled in once the gate opens, whichever came first. */
const ORDER: readonly Incoming["kind"][] = ["tap", "approve"];

/**
 * Taps and approve links, the ones that launched the app included. The gate is shut while
 * `status` is `"loading"` (the saved pairings are being read) or `offer` is true (the
 * notifications step is up): what comes then waits, the newest of each kind only, and is handled
 * once the gate opens, the tap first. The listeners are set up once, and stop with the caller.
 */
export function useIncoming(fleet: Fleet, { status, offer }: { status: HubStatus; offer: boolean }): void {
  const router = useRouter();
  const nav = useNavigationContainerRef();
  const pathname = usePathname();
  // One more for each approve link: a link waiting for its Mac's list opens only if no newer came.
  const linkSeq = useRef(0);
  const waiting = useRef<Waiting>({});

  // A tap opens the session it names on the Mac it names (`Fleet.tapKey`: the pairing of the
  // push's channel id), as the drawer does (back to it when it is in the stack); unpaired, the
  // phone can only pair. A tap for no valid session, a channel no pairing has, none (a push from
  // before the relay, naming a hostname), or a session that Mac has ended lands on the Inbox, and
  // nothing is sent. (The Session screen handles a session found gone once its Mac lists.)
  const open = (tap: Tap) => {
    if (status === "unpaired") {
      router.replace("/pair");
      return;
    }
    const key = fleet.tapKey(tap);
    if (key === null) router.replace("/");
    else openSession(router, nav.getRootState(), pathname, key);
  };
  // The Island's Allow (`octet://approve/<channel id>/<raw>/<approval>`, src/navigation.ts): for a known
  // Mac (`Fleet.approveNow`, through `keyFor`), a session it lists as live and that approval
  // waiting there, the session opens as from a tap, and its Permission card asks for Face ID and
  // waits out the arm as everywhere. Anything else, a forged, stale or unknown link, opens the
  // Inbox. The link sends nothing. Before that Mac has listed (just after a cold start) the Inbox
  // shows while it waits, and the session opens over it only if the user is still there and no
  // newer link came.
  const approve = (url: string) => {
    if (status === "unpaired") {
      router.replace("/pair");
      return;
    }
    const link = parseApproveLink(url);
    const now = link === null ? null : fleet.approveNow(link);
    linkSeq.current += 1;
    if (typeof now === "string") {
      openSession(router, nav.getRootState(), pathname, now);
      return;
    }
    router.replace("/");
    if (link === null || now === null) return;
    const seq = linkSeq.current;
    void fleet.approveKey(link).then((key) => {
      if (key === null || linkSeq.current !== seq || route.current.pathname !== "/") return;
      openSession(router, nav.getRootState(), "/", key);
    });
  };
  const handle = (item: Incoming) => {
    if (item.kind === "tap") open(item.tap);
    else approve(item.url);
  };
  // The latest of these, for the listeners below, which are set up once.
  const route = useLatest({ status, offer, handle, pathname });

  useEffect(() => {
    if (status === "loading" || offer) return;
    // A tap or a link that arrived before the saved pairings were read, or during the
    // notifications step.
    const ready = waiting.current;
    waiting.current = {};
    for (const kind of ORDER) {
      const item = ready[kind];
      if (item !== undefined) handle(item);
    }
  });

  useEffect(() => {
    const arrive = (item: Incoming) => {
      if (route.current.status === "loading" || route.current.offer) waiting.current[item.kind] = item;
      else route.current.handle(item);
    };
    const stopLinks = watchApproveLinks((url) => arrive({ kind: "approve", url }));
    const stopTaps = watchTaps((tap) => arrive({ kind: "tap", tap }));
    return () => {
      stopLinks();
      stopTaps();
    };
  }, [route]);
}
