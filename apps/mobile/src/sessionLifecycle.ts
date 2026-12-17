// What the three screens of one session (the Conversation, Changes and Usage) share: the session
// the route names and its Mac, the stream held while the screen is in front, the workspace
// remembered after the session leaves the list, and one push to another screen per time in front.
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";

import { useLatest } from "./hooks/useLatest";
import { useClient, useLinks } from "./fleet";
import { macOfKey } from "./macs";
import { octetStore, releaseSession, unwatch, useSessionHead, watch } from "./store";

/** The session the route names (its `id` param, a key; "" when it has none) and its Mac (null for
 * an id that is not a key, which names no session on any Mac). */
export function useSessionKey(): { id: string; macId: string | null } {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = typeof params.id === "string" ? params.id : "";
  return { id, macId: macOfKey(id) };
}

interface WatchOptions {
  /** Takes a hold only on a session that is listed and has not ended, and has nothing to let go
   * of otherwise (Changes and Usage show what the phone holds: the hub would refuse the rest).
   * Without it, any session that has not ended is watched, and an ended one is still let go of on
   * leaving. */
  listedOnly?: boolean;
  /** Asked as the screen leaves: true lets the session's view go (`releaseSession`), for the
   * Conversation of an ended session. Without it, nothing is released. */
  releaseOnLeave?: () => boolean;
}

/**
 * Streams session `id` while the screen is in front. Navigation blurs the screen under before it
 * focuses the one over, so opening Usage over the Conversation is one unsubscribe and one
 * resubscribe (a cursor resume, not a replay); `watch` counts holds, so the other order would not
 * drop the stream either.
 *
 * Only with the Mac's link as it is now: a client the effect read before the Mac was paired again
 * would leave a hold on the new link that its cleanup never gives back. Likewise on leaving: if
 * the Mac went or paired again, what the old client held went with it, and a new client is not
 * this effect's to let go of.
 */
export function useWatchSession(id: string, { listedOnly = false, releaseOnLeave }: WatchOptions = {}): void {
  const macId = macOfKey(id);
  const links = useLinks();
  const client = useClient(macId);
  const release = useLatest(releaseOnLeave);
  useFocusEffect(
    useCallback(() => {
      if (!client || id === "" || macId === null || links.client(macId) !== client) return;
      const ended = octetStore.getState().bySession.get(id)?.ended;
      if (listedOnly) {
        // An ended session's view is what it left behind: nothing more to stream. Not in the list:
        // the hub would refuse.
        if (ended) return;
        if (octetStore.getState().sessions.every((x) => x.id !== id)) return;
      }
      if (!ended) watch(octetStore, links, id);
      return () => {
        if (macId === null || links.client(macId) !== client) return;
        unwatch(links, id);
        if (release.current?.()) releaseSession(octetStore, links, id);
      };
    }, [client, links, macId, id, listedOnly, release]),
  );
}

/** The workspace of session `id`, outliving the session's place in the list; `routed`, when the
 * route carries one, gives it for a session the screen never saw listed. */
export function useLastWorkspace(id: string, routed?: string): string | undefined {
  const { workspace } = useSessionHead(id);
  const [last, setLast] = useState(workspace);
  if (workspace !== undefined && workspace !== last) setLast(workspace);
  return last ?? (routed === undefined || routed === "" ? undefined : routed);
}

/**
 * `push` to a screen, once per time in front: a second tap while the first screen opens would
 * stack a second copy. `push` is true if it pushed. `pushed` says whether this screen has since it
 * was last in front (the Conversation lets go of an ended session's view on leaving only when it
 * did not leave for a screen of its own).
 */
export function usePushOnce(): { push: (href: Href) => boolean; pushed: () => boolean } {
  const router = useRouter();
  const out = useRef(false);
  useFocusEffect(
    useCallback(() => {
      out.current = false; // in front again
    }, []),
  );
  const push = useCallback(
    (href: Href): boolean => {
      if (out.current) return false;
      out.current = true;
      router.push(href);
      return true;
    },
    [router],
  );
  const pushed = useCallback(() => out.current, []);
  return { push, pushed };
}
