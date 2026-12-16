// The store fed by one Mac's client (feed.ts): the client's state, its batches as one commit, a
// session refused or listed again, an ended session held and let go, and the feed stopped. More than
// one Mac is in feed.macs.test.ts.
import { FakeClock, Sockets, identityOf, linksOf } from "../testing/fakes";
import { HubClient } from "../client/HubClient";
import type { Links } from "../macs";
import { connectStore, createOctetStore, unwatch, watch, type OctetStore } from ".";
import { M, k } from "../testing/keys";
import { info } from "../testing/builders";
import { resetSeqs } from "../testing/storeRig";

let store: OctetStore;
/** The links of the client a `rig` made. */
let links: Links = linksOf(new Map());
beforeEach(() => {
  resetSeqs();
  store = createOctetStore();
});
const view = (id: string) => {
  const v = store.getState().bySession.get(k(id));
  if (!v) throw new Error(`no view for ${id}`);
  return v;
};

describe("with a client", () => {
  function rig() {
    const sockets = new Sockets();
    const clock = new FakeClock();
    const client = new HubClient({ ...identityOf("mac"), factory: sockets.factory, now: clock.now, schedule: clock.schedule, random: () => 1 });
    links = linksOf(new Map([[M, client]]));
    const off = connectStore(store, client, { mac: M, links, now: clock.now, schedule: clock.schedule });
    client.start();
    sockets.last.open();
    sockets.last.receive({ type: "welcome", device: "iPhone" });
    clock.advance(50);
    return { sockets, clock, client, off };
  }

  it("follows the client's state", () => {
    const { client, off } = rig();
    expect(store.getState().hubs.get(M)).toBe("ready");
    expect(client.state).toBe("ready");
    off();
  });

  it("delivers a client batch as one commit, and a reset in its place", () => {
    const { sockets, clock, off } = rig();
    watch(store, links, k("a"));
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "hello" } });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 2, event: { type: "text", data: "hi " } });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 3, event: { type: "text", data: "there" } });
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    clock.advance(50);
    expect(calls).toHaveLength(1);
    expect(view("a").transcript.entries).toMatchObject([{ text: "hello" }, { text: "hi there" }]);
    off();
  });

  it("a non-retryable subscribe refusal forgets the session and marks its view failed", () => {
    const { sockets, client, off } = rig();
    const forget = jest.spyOn(client, "forget");
    watch(store, links, k("a"));
    const req = sockets.last.commandsOf("subscribe")[0]?.req;
    sockets.last.receive({ type: "refused", req, reason: "That session is not allowed", code: "not_allowed" });
    expect(forget).toHaveBeenCalledWith("a");
    expect(view("a").failed).toBe("That session is not allowed");
    off();
  });

  it("a session refused for good and then listed again is streamed again while a screen holds it", () => {
    const { sockets, clock, off } = rig();
    // A deep link to a session the Mac has not started yet: refused, so the screen says why.
    watch(store, links, k("a"));
    const first = sockets.last.commandsOf("subscribe")[0]?.req;
    sockets.last.receive({ type: "refused", req: first, reason: "No such session", code: "invalid" });
    expect(view("a").failed).toBe("No such session");
    sockets.last.receive({ type: "sessions", sessions: [info("b")] });
    clock.advance(50);
    expect(view("a").failed).toBe("No such session");
    expect(sockets.last.commandsOf("subscribe")).toHaveLength(1);
    // It starts: listed now, so the failure is over and the screen streams it.
    sockets.last.receive({ type: "sessions", sessions: [info("a"), info("b")] });
    clock.advance(50);
    expect(view("a").failed).toBeNull();
    expect(sockets.last.commandsOf("subscribe").map((c) => c.session)).toEqual(["a", "a"]);
    // A list that changes again does not ask a second time.
    sockets.last.receive({ type: "sessions", sessions: [info("a", { phase: "running" }), info("b")] });
    clock.advance(50);
    expect(sockets.last.commandsOf("subscribe")).toHaveLength(2);
    off();
  });

  it("the re-stream of a re-listed session adds no screen hold: one unwatch ends it and it is no longer shown", () => {
    const { sockets, clock, off } = rig();
    watch(store, links, k("a"));
    const first = sockets.last.commandsOf("subscribe")[0]?.req;
    sockets.last.receive({ type: "refused", req: first, reason: "No such session", code: "invalid" });
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    clock.advance(50);
    expect(sockets.last.commandsOf("subscribe")).toHaveLength(2);
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "hi a" } });
    clock.advance(50);
    unwatch(links, k("a"));
    expect(sockets.last.commandsOf("unsubscribe")).toHaveLength(1);
    // Not shown any more: four sessions seen after it push its transcript out.
    const others = ["b", "c", "d", "e"];
    sockets.last.receive({ type: "sessions", sessions: ["a", ...others].map((id) => info(id)) });
    for (const id of others) {
      watch(store, links, k(id));
      sockets.last.receive({ type: "subscribed", session: id, from: "start", journals: ["j1"] });
      sockets.last.receive({ type: "event", session: id, journal: "j1", seq: 1, event: { type: "user", data: `hi ${id}` } });
      clock.advance(50);
    }
    expect(view("a").transcript.entries).toHaveLength(0);
    off();
  });

  it("a session refused and listed again is not streamed when no screen holds it", () => {
    const { sockets, clock, off } = rig();
    watch(store, links, k("a"));
    const req = sockets.last.commandsOf("subscribe")[0]?.req;
    sockets.last.receive({ type: "refused", req, reason: "No such session", code: "invalid" });
    unwatch(links, k("a")); // the user left its screen (an unlisted failed view is released then)
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    clock.advance(50);
    expect(sockets.last.commandsOf("subscribe")).toHaveLength(1);
    off();
  });

  it("holds an ended session for ten minutes, then forgets it", () => {
    const { sockets, clock, client, off } = rig();
    const forget = jest.spyOn(client, "forget");
    sockets.last.receive({ type: "sessions", sessions: [info("a"), info("b")] });
    watch(store, links, k("a"));
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "x" } });
    clock.advance(50);
    sockets.last.receive({ type: "sessions", sessions: [info("b")] });
    clock.advance(50);
    expect(view("a").ended).toBe(true);
    expect(forget).not.toHaveBeenCalled();
    clock.advance(10 * 60_000 - 100);
    expect(forget).not.toHaveBeenCalled();
    clock.advance(200);
    expect(forget).toHaveBeenCalledWith("a");
    expect(forget).not.toHaveBeenCalledWith("b");
    expect(store.getState().bySession.has(k("a"))).toBe(false);
    off();
  });

  it("a new feed of the Mac (a pairing again) still lets an ended session go after ten minutes", () => {
    const { sockets, clock, off } = rig();
    sockets.last.receive({ type: "sessions", sessions: [info("a"), info("b")] });
    watch(store, links, k("a"));
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "x" } });
    clock.advance(50);
    sockets.last.receive({ type: "sessions", sessions: [info("b")] });
    clock.advance(50);
    expect(view("a").ended).toBe(true);
    // The old feed goes with its timer, but the view stays; the new client never listed `a`.
    off();
    const sockets2 = new Sockets();
    const client2 = new HubClient({ ...identityOf("mac"), factory: sockets2.factory, now: clock.now, schedule: clock.schedule, random: () => 1 });
    links = linksOf(new Map([[M, client2]]));
    const forget = jest.spyOn(client2, "forget");
    const off2 = connectStore(store, client2, { mac: M, links, now: clock.now, schedule: clock.schedule });
    client2.start();
    sockets2.last.open();
    sockets2.last.receive({ type: "welcome", device: "iPhone" });
    sockets2.last.receive({ type: "sessions", sessions: [info("b")] });
    clock.advance(50);
    expect(view("a").ended).toBe(true);
    clock.advance(10 * 60_000 - 100);
    expect(store.getState().bySession.has(k("a"))).toBe(true);
    clock.advance(200);
    expect(store.getState().bySession.has(k("a"))).toBe(false);
    expect(forget).toHaveBeenCalledWith("a");
    expect(forget).not.toHaveBeenCalledWith("b");
    off2();
  });

  it("a session that leaves the list with no view is forgotten at once, with no timer", () => {
    const { sockets, clock, client, off } = rig();
    const forget = jest.spyOn(client, "forget");
    sockets.last.receive({ type: "sessions", sessions: [info("a"), info("b")] });
    clock.advance(50);
    watch(store, links, k("a")); // asked for, but nothing has come of it yet
    const timers = clock.pending;
    sockets.last.receive({ type: "sessions", sessions: [info("b")] });
    clock.advance(50);
    expect(store.getState().bySession.has(k("a"))).toBe(false);
    expect(forget).toHaveBeenCalledWith("a");
    expect(forget).not.toHaveBeenCalledWith("b");
    expect(clock.pending).toBe(timers);
    off();
  });

  it("a session listed again keeps its view and loses its timer", () => {
    const { sockets, clock, client, off } = rig();
    const forget = jest.spyOn(client, "forget");
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    watch(store, links, k("a"));
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "x" } });
    clock.advance(50);
    sockets.last.receive({ type: "sessions", sessions: [] });
    clock.advance(50);
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    clock.advance(50);
    clock.advance(11 * 60_000);
    expect(forget).not.toHaveBeenCalled();
    expect(view("a").ended).toBe(false);
    off();
  });

  it("stops listening when disconnected", () => {
    const { off, sockets, clock } = rig();
    off();
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    clock.advance(50);
    expect(store.getState().sessions).toEqual([]);
  });
});
