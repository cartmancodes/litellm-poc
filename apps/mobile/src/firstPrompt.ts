// A New session's first prompt, which goes once its session can take a turn. The Mac lists a
// session as soon as its terminal UI is up, while the vendor may still be connecting, and the desk
// refuses a prompt then ("Wait for the connection, or /reconnect"). So the prompt waits for the
// session's phase to be idle or running (from the list, or from its own state), for at most
// `FIRST_WAIT_MS` of the phone hearing from its Mac, and is sent once. A session that stops or does
// not connect in time gets the text back in its prompt; one that ends says so. Plain TypeScript
// over the store.
import { macOfKey } from "./macs";
import { engineName } from "./sessionWords";
import { failure } from "./send";
import { hasEnded, type OctetState, type OctetStore } from "./store";

/** How long a first prompt waits for its session to connect, counted only while its Mac's list is
 * current (the link ready, and a list come over it): away, the phone cannot see it connect. */
export const FIRST_WAIT_MS = 60_000;
/** The Conversation's NOW line while its first prompt waits. */
export const FIRST_WAITING = "Connecting — your prompt goes next";
/** Said after a first prompt the Mac did not take. */
export const KEPT_TEXT = "Your text is in the prompt.";
export const STOPPED_FIRST = `The session stopped before it took your prompt. ${KEPT_TEXT}`;
export const ENDED_FIRST = "The session ended before it took your prompt.";
export const lateFirst = (engine: string): string =>
  `${engine} didn't connect within ${FIRST_WAIT_MS / 1000} s. ${KEPT_TEXT}`;

type Where = "ready" | "connecting" | "stopped" | "ended";

/** Where session `id` is, for its first prompt: it can take a turn (idle or running, by its row or
 * its state), it stopped, it ended, or it is still connecting. */
function where(st: OctetState, id: string): Where {
  if (hasEnded(st, id)) return "ended";
  const listed = st.sessions.find((s) => s.id === id)?.phase;
  const streamed = st.bySession.get(id)?.state?.phase;
  const turns = (phase: string | undefined) => phase === "idle" || phase === "running";
  if (turns(listed) || turns(streamed)) return "ready";
  if (listed === "stopped" || streamed === "stopped") return "stopped";
  return "connecting";
}

/**
 * Sends `text` as the first prompt of `session` through `send`, now if the session can take a
 * turn, else once it can. Settles to a note for the user, or null when it went. A refusal, a stop
 * or a wait past `waitMs` puts the text back as the session's draft; a session that ends, or is
 * forgotten (its Mac unpaired), sends nothing. Sent at most once.
 */
export function sendFirst(
  store: OctetStore,
  session: string,
  text: string,
  send: (text: string) => Promise<unknown>,
  waitMs: number = FIRST_WAIT_MS,
): Promise<string | null> {
  const keep = (note: string): string => {
    store.getState().setDraft(session, text);
    return note;
  };
  const go = (): Promise<string | null> =>
    send(text).then(
      () => null,
      (error: unknown) => keep(`${failure(error).text.replace(/\.$/, "")}. ${KEPT_TEXT}`),
    );
  const now = where(store.getState(), session);
  if (now === "ready") return go();
  if (now === "ended") return Promise.resolve(ENDED_FIRST);
  if (now === "stopped") return Promise.resolve(keep(STOPPED_FIRST));

  const engine = store.getState().sessions.find((s) => s.id === session)?.engine;
  const late = lateFirst(engine ? engineName(engine) : "The session");
  store.getState().setFirst(session, text);
  return new Promise((resolve) => {
    const mac = macOfKey(session);
    let done = false;
    // The wait left, and the timer counting it down while the Mac's list is current. The app in
    // the background stops its links, so the timer stops before the app sleeps; back, it starts
    // again once the Mac lists afresh, and `look` has seen that list first.
    let left = waitMs;
    let since = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const heard = (st: OctetState) => mac === null || st.current.has(mac);
    const pause = () => {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      left = Math.max(0, left - (Date.now() - since));
    };
    const count = (st: OctetState) => {
      if (!heard(st)) pause();
      else if (timer === null) {
        since = Date.now();
        timer = setTimeout(() => {
          timer = null;
          // A list gone stale, the store not yet told: wait for the next one.
          if (!heard(store.getState())) return;
          finish(() => keep(late));
        }, left);
      }
    };
    const finish = (then: () => Promise<string | null> | string | null) => {
      if (done) return;
      done = true;
      pause();
      stop();
      store.getState().setFirst(session, null);
      resolve(then());
    };
    const look = (st: OctetState) => {
      if (done) return;
      // Forgotten (its Mac was unpaired, or the store reset): nothing to send, nothing to say.
      if (!st.firsts.has(session)) {
        finish(() => null);
        return;
      }
      switch (where(st, session)) {
        case "ready":
          finish(go);
          return;
        case "stopped":
          finish(() => keep(STOPPED_FIRST));
          return;
        case "ended":
          finish(() => ENDED_FIRST);
          return;
        case "connecting":
          count(st);
          return;
      }
    };
    const stop = store.subscribe(look);
    count(store.getState());
  });
}
