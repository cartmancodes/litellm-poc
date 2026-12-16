// A session's view in the store: its transcript as events come and replay, its front approval, a
// session that ends and a fresh start marked in it; and the views streamed for screens (views.ts):
// what `watch` and `unwatch` ask of a client, the budget of transcripts kept, and `releaseSession`.
import { act } from "@testing-library/react-native";

import { FakeClock, Sockets, identityOf, linksOf } from "../testing/fakes";
import { HubClient } from "../client/HubClient";
import { type JournalEvent, type SessionInfo, type ToPhone } from "../protocol";
import { entrySize } from "../model/transcript";
import type { BatchItem } from "../client/HubClient";
import type { Links } from "../macs";
import { MAX_VIEWS, connectStore, createOctetStore, releaseSession, unwatch, watch, type OctetStore } from ".";
import { M, applyFor, k, keyed } from "../testing/keys";
import { info } from "../testing/builders";
import { sessions, journalEvent, text, user, subscribedFrom, stateFrame, catalogFrame, resetSeqs } from "../testing/storeRig";

let store: OctetStore;
/** Mac M's frames, applied as its feed applies them. */
const applyM = (frames: readonly BatchItem[]): string[] => applyFor(store, M, keyed(frames));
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

describe("events", () => {
  it("an event for session A does not change session B", () => {
    applyM([sessions(info("a"), info("b")), user("a", "hi"), user("b", "yo")]);
    const b = view("b");
    const bTranscript = b.transcript;
    const before = store.getState();
    applyM([text("a", "hello")]);
    expect(view("b")).toBe(b);
    expect(view("b").transcript).toBe(bTranscript);
    expect(store.getState().sessions).toBe(before.sessions);
    expect(view("a").transcript.entries).toHaveLength(2);
    // And inside A, the user entry kept its identity.
    expect(view("a").transcript.entries[0]).toMatchObject({ kind: "user", text: "hi" });
  });

  it("the untouched entries of a session keep their identity", () => {
    applyM([user("a", "hi"), text("a", "he")]);
    const first = view("a").transcript.entries[0];
    applyM([text("a", "llo")]);
    expect(view("a").transcript.entries[0]).toBe(first);
    expect(view("a").transcript.entries[1]).toMatchObject({ text: "hello" });
  });

  it("a whole batch is one commit", () => {
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    const frames: ToPhone[] = [sessions(info("a"), info("b"))];
    for (let i = 0; i < 100; i++) frames.push(text(i % 2 ? "a" : "b", "w "));
    applyM(frames);
    expect(calls).toHaveLength(1);
    expect(view("a").transcript.entries[0]).toMatchObject({ text: "w ".repeat(50) });
  });

  it("an empty or all-ignored batch commits nothing", () => {
    applyM([user("a", "hi")]);
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    const ignored: ToPhone[] = [
      subscribedFrom("a", "cursor"),
      journalEvent("a", { type: "ready", data: "id" }),
      journalEvent("a", { type: "models", data: [] }),
      { v: 1, type: "event", session: "a", journal: "j1", seq: 99, event: { type: "from_the_future", data: 1 } },
      { v: 1, type: "ack", req: 1, message: "ok" },
    ];
    applyM(ignored);
    applyM([]);
    expect(calls).toEqual([]);
  });

  it("keeps the mode, model and usage records", () => {
    applyM([journalEvent("a", { type: "mode", data: "auto" }), journalEvent("a", { type: "usage", data: "1k" })]);
    expect(view("a")).toMatchObject({ mode: "auto", usage: "1k" });
  });

  it("survives garbage event data", () => {
    const junk = journalEvent("a", { type: "tool", data: 5 } as unknown as JournalEvent);
    expect(() => applyM([junk, journalEvent("a", { type: "text", data: null } as unknown as JournalEvent)])).not.toThrow();
  });

  it("bounds the transcript at 1,000 entries even when one batch brings 3,000", () => {
    const frames: ToPhone[] = [];
    for (let i = 0; i < 3_000; i++) frames.push(user("a", `m${i}`));
    applyM(frames);
    const t = view("a").transcript;
    expect(t.entries).toHaveLength(1_000);
    expect(t.bytes).toBe(t.entries.reduce((n, e) => n + entrySize(e), 0));
  });
});

describe("a_reset_replaces_the_transcript", () => {
  it("replaces it when subscribed says from start, in order within the batch", () => {
    applyM([user("a", "old one"), text("a", "old two"), journalEvent("a", { type: "approval", data: { id: 1, detail: "{}", summary: { action: "x", files: [], scope: "s" } } })]);
    expect(view("a").transcript.entries).toHaveLength(2);
    expect(view("a").approvals).toHaveLength(1);
    applyM([text("a", "stale live"), subscribedFrom("a", "start"), user("a", "new one"), text("a", "new two")]);
    expect(view("a").transcript.entries).toMatchObject([{ kind: "user", text: "new one" }, { kind: "reply", text: "new two" }]);
    expect(view("a").approvals).toEqual([]);
  });

  it("leaves other sessions alone", () => {
    applyM([user("a", "x"), user("b", "y")]);
    const b = view("b");
    applyM([subscribedFrom("a", "start")]);
    expect(view("a").transcript.entries).toEqual([]);
    expect(view("b")).toBe(b);
  });

  it("a replay that arrives across batches ends in the same transcript", () => {
    applyM([user("a", "old")]);
    applyM([subscribedFrom("a", "start")]);
    applyM([user("a", "one"), text("a", "two")]);
    applyM([text("a", " three")]);
    expect(view("a").transcript.entries).toMatchObject([{ text: "one" }, { text: "two three" }]);
  });
});

describe("a session's front approval", () => {
  /** The first approval waiting in session `a`'s row, which is what the Inbox answers; null when none. */
  const front = () => store.getState().sessions.find((x) => x.id === k("a"))?.approval ?? null;
  const summary = { action: "Run Bash", command: "ls", files: [], scope: "this call" };

  it("is the same object while the row's approval does not change", async () => {
    const row = () => info("a", { approvals: 1, approval: { id: 4, summary: { ...summary, files: [...summary.files] } } });
    await act(async () => applyM([sessions(row())]));
    const first = front();
    expect(first).not.toBeNull();
    const before = store.getState().sessions;
    await act(async () => applyM([sessions(row())]));
    expect(front()).toBe(first);
    expect(store.getState().sessions).toBe(before);
    await act(async () => applyM([sessions({ ...row(), approval: { id: 5, summary } })]));
    expect(front()).not.toBe(first);
    expect(front()?.id).toBe(5);
  });

  it("is cleaned as a state approval is: control characters out, long text cut", async () => {
    const hostile = { action: "Run\u202E Bash\u0007", command: "ls\u202E", files: ["a\u0000b"], scope: "x".repeat(5000) };
    await act(async () => applyM([sessions(info("a", { approvals: 1, approval: { id: 1, summary: hostile } }))]));
    applyM([stateFrame("b", { approvals: [{ id: 1, summary: hostile }] })]);
    const fromState = view("b").approvals[0]?.summary;
    expect(front()?.summary).toEqual(fromState);
    expect(front()?.summary.action).not.toMatch(/[\u202E\u0007]/);
    expect(front()?.summary.scope.length).toBeLessThan(5000);
  });

  it("is dropped when the row's approval is not one", async () => {
    const bad = [null, "x", { id: "1", summary }, { id: 1.5, summary }, { summary }];
    for (const approval of bad) {
      await act(async () => applyM([sessions(info("a", { approval } as unknown as Partial<SessionInfo>))]));
      expect(front()).toBeNull();
    }
    // A summary that is not an object still gives an approval, with an empty summary.
    await act(async () => applyM([sessions(info("a", { approval: { id: 2, summary: "x" } } as unknown as Partial<SessionInfo>))]));
    expect(front()).toEqual({ id: 2, summary: { action: "", files: [], scope: "" } });
  });
});

describe("sessions that end", () => {
  it("keep their view, marked ended, and are returned once", () => {
    applyM([sessions(info("a"), info("b")), user("a", "x"), user("b", "y")]);
    const b = view("b");
    const ended = applyM([sessions(info("b"))]);
    expect(ended).toEqual([k("a")]);
    expect(view("a").ended).toBe(true);
    expect(view("a").transcript.entries).toHaveLength(1);
    expect(view("b")).toBe(b);
    expect(applyM([sessions(info("b"))])).toEqual([]);
  });

  it("can still bring its last events", () => {
    applyM([sessions(info("a")), user("a", "x")]);
    applyM([sessions()]);
    applyM([text("a", "final words")]);
    expect(view("a").ended).toBe(true);
    expect(view("a").transcript.entries[1]).toMatchObject({ text: "final words" });
  });

  it("are live again when listed again", () => {
    applyM([sessions(info("a")), user("a", "x")]);
    applyM([sessions()]);
    applyM([sessions(info("a"))]);
    expect(view("a").ended).toBe(false);
  });

  it("release() also takes a failed view of a session not listed, but not of a listed one", () => {
    applyM([sessions(info("a"))]);
    store.getState().subscribeFailed(k("zzz"), "No such session");
    store.getState().subscribeFailed(k("a"), "Busy");
    expect(store.getState().release(k("zzz"))).toBe(true);
    expect(store.getState().bySession.has(k("zzz"))).toBe(false);
    expect(store.getState().release(k("a"))).toBe(false);
    expect(store.getState().bySession.has(k("a"))).toBe(true);
  });

  it("are released by release(), which only takes an ended view", () => {
    applyM([sessions(info("a"), info("b")), user("a", "x"), user("b", "y")]);
    applyM([sessions(info("b"))]);
    expect(store.getState().release(k("b"))).toBe(false);
    expect(store.getState().release(k("a"))).toBe(true);
    expect(store.getState().bySession.has(k("a"))).toBe(false);
    expect(store.getState().bySession.has(k("b"))).toBe(true);
  });

  it("keep the view of a session never listed (events before the list)", () => {
    applyM([user("early", "x")]);
    expect(applyM([sessions(info("b"))])).toEqual([]);
    expect(view("early").ended).toBe(false);
  });
});

describe("a fresh start marked in the transcript", () => {
  const apply = (...frames: ToPhone[]) => act(async () => void applyM(frames));
  const NOTE = "Fresh conversation — the earlier one is above.";
  const lines = (id: string) => view(id).transcript.entries.map((e) => [e.kind, "text" in e ? e.text : ""]);

  it("addNote puts the divider after the old conversation once, and new-journal events land below it", async () => {
    await apply(sessions(info("a")), subscribedFrom("a", "start"), user("a", "old"), text("a", "old reply"), { v: 1, type: "replayed", session: "a" } as never);
    expect(store.getState().addNote(k("a"), NOTE)).toBe(true);
    expect(store.getState().addNote(k("a"), NOTE)).toBe(true); // a repeated ack: nothing more
    await apply(
      { v: 1, type: "event", session: "a", journal: "j2", seq: 1, event: { type: "user", data: "new" } },
      { v: 1, type: "event", session: "a", journal: "j2", seq: 2, event: { type: "text", data: "new reply" } },
    );
    expect(lines("a")).toEqual([
      ["user", "old"],
      ["reply", "old reply"],
      ["note", NOTE],
      ["user", "new"],
      ["reply", "new reply"],
    ]);
  });

  it("a /new acked while a replay from the start still holds the old entries lands after them and before the new journal", async () => {
    await apply(sessions(info("a")), subscribedFrom("a", "start"), user("a", "old question"));
    // The screen comes back: a replay from the start begins, and has brought nothing yet.
    await apply(subscribedFrom("a", "start"));
    expect(view("a").replaying).toBe(true);
    expect(store.getState().addNote(k("a"), NOTE)).toBe(true);
    await apply(user("a", "old question"), { v: 1, type: "replayed", session: "a" } as never);
    await apply({ v: 1, type: "event", session: "a", journal: "j2", seq: 1, event: { type: "user", data: "new question" } });
    expect(lines("a")).toEqual([
      ["user", "old question"],
      ["note", NOTE],
      ["user", "new question"],
    ]);
  });

  it("is made again at the new journal's first record on a replay from the start, and after the transcript was let go", async () => {
    const j2 = (seq: number, data: string): ToPhone => ({ v: 1, type: "event", session: "a", journal: "j2", seq, event: { type: "user", data } });
    const replay = (): ToPhone[] => [
      { v: 1, type: "subscribed", session: "a", from: "start", journals: ["j1", "j2"] },
      user("a", "old"),
      j2(1, "new"),
      { v: 1, type: "replayed", session: "a" } as never,
    ];
    await apply(sessions(info("a")), subscribedFrom("a", "start"), user("a", "old"), { v: 1, type: "replayed", session: "a" } as never);
    store.getState().addNote(k("a"), NOTE);
    await apply(j2(1, "new"));
    const placed = [
      ["user", "old"],
      ["note", NOTE],
      ["user", "new"],
    ];
    expect(lines("a")).toEqual(placed);
    await apply(...replay());
    expect(lines("a")).toEqual(placed);
    expect(store.getState().evict(k("a"))).toBe(true);
    await apply(...replay());
    expect(lines("a")).toEqual(placed);
  });

  it("is not made for a session the store holds no view of: a later watch must still start fresh", () => {
    expect(store.getState().addNote(k("zz"), NOTE)).toBe(false);
    expect(store.getState().bySession.has(k("zz"))).toBe(false);
  });

  it("changes nothing for the other sessions' views", async () => {
    await apply(sessions(info("a"), info("b")), subscribedFrom("a", "start"), user("a", "x"), subscribedFrom("b", "start"), user("b", "y"));
    const b = view("b");
    store.getState().addNote(k("a"), NOTE);
    expect(view("b")).toBe(b);
  });
});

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

  it("keeps the transcripts of the 4 sessions seen last; one seen before them is let go and replays from the start", () => {
    expect(MAX_VIEWS).toBe(4);
    const { sockets, clock, off } = rig();
    const ids = ["a", "b", "c", "d", "e"];
    sockets.last.receive({ type: "sessions", sessions: ids.map((id) => info(id)) });
    const visit = (id: string) => {
      watch(store, links, k(id));
      sockets.last.receive({ type: "subscribed", session: id, from: "start", journals: ["j1"] });
      sockets.last.receive({ type: "event", session: id, journal: "j1", seq: 1, event: { type: "user", data: `hi ${id}` } });
      sockets.last.receive(catalogFrame(id));
      clock.advance(50);
      unwatch(links, k(id));
      const req = sockets.last.commandsOf("unsubscribe").at(-1)?.req;
      sockets.last.receive({ type: "ack", req, message: "" });
      clock.advance(50);
    };
    ids.forEach(visit);
    const holding = () => ids.filter((id) => (store.getState().bySession.get(k(id))?.transcript.entries.length ?? 0) > 0);
    expect(holding()).toEqual(["b", "c", "d", "e"]);
    // What the other screens read of it stays: its catalog (for New), its last state.
    expect(view("a").catalog).not.toBeNull();
    const asked = (id: string) => sockets.last.commandsOf("subscribe").filter((c) => c.session === id).at(-1);
    // One still held resumes after its cursor; the one let go starts over.
    watch(store, links, k("e"));
    expect(asked("e")).toHaveProperty("after");
    watch(store, links, k("a"));
    expect(asked("a")).not.toHaveProperty("after");
    // Seeing it made "b" the oldest of five: let go.
    expect(holding()).toEqual(["c", "d", "e"]);
    off();
  });

  it("releaseSession forgets at once and cancels the timer", () => {
    const { sockets, clock, client, off } = rig();
    const forget = jest.spyOn(client, "forget");
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    watch(store, links, k("a"));
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "x" } });
    clock.advance(50);
    sockets.last.receive({ type: "sessions", sessions: [] });
    clock.advance(50);
    const timers = clock.pending;
    releaseSession(store, links, k("a"));
    expect(forget).toHaveBeenCalledWith("a");
    expect(store.getState().bySession.has(k("a"))).toBe(false);
    expect(clock.pending).toBe(timers - 1);
    off();
  });

  it("releaseSession leaves a live session alone", () => {
    const { sockets, clock, client, off } = rig();
    const forget = jest.spyOn(client, "forget");
    sockets.last.receive({ type: "sessions", sessions: [info("a")] });
    watch(store, links, k("a"));
    sockets.last.receive({ type: "subscribed", session: "a", from: "start", journals: ["j1"] });
    sockets.last.receive({ type: "event", session: "a", journal: "j1", seq: 1, event: { type: "user", data: "x" } });
    clock.advance(50);
    releaseSession(store, links, k("a"));
    expect(forget).not.toHaveBeenCalled();
    expect(view("a")).toBeDefined();
    off();
  });

  it("watch subscribes fresh only a session the store holds nothing of", () => {
    const { sockets, client, off } = rig();
    const subscribe = jest.spyOn(client, "subscribe");
    watch(store, links, k("a"));
    expect(subscribe).toHaveBeenLastCalledWith("a", true);
    applyM([user("a", "x")]);
    watch(store, links, k("a"));
    expect(subscribe).toHaveBeenLastCalledWith("a", false);
    expect(sockets.last.commandsOf("subscribe")).toHaveLength(1);
    off();
  });

  it("watch asked twice before any event does not resubscribe", () => {
    const { sockets, off } = rig();
    watch(store, links, k("a"));
    watch(store, links, k("a"));
    expect(sockets.last.commandsOf("subscribe")).toHaveLength(1);
    expect(sockets.last.commandsOf("unsubscribe")).toHaveLength(0);
    off();
  });

  it("unwatch unsubscribes and keeps the transcript for a resume", () => {
    const { sockets, client, off } = rig();
    watch(store, links, k("a"));
    applyM([user("a", "x")]);
    unwatch(links, k("a"));
    expect(sockets.last.commandsOf("unsubscribe")).toHaveLength(1);
    expect(view("a").transcript.entries).toHaveLength(1);
    const subscribe = jest.spyOn(client, "subscribe");
    watch(store, links, k("a"));
    expect(subscribe).toHaveBeenLastCalledWith("a", false);
    off();
  });

  // Usage opens over the Conversation: both screens watch the one session.
  it("two screens watching one session: the first to leave does not unsubscribe it", () => {
    const { sockets, off } = rig();
    watch(store, links, k("a"));
    watch(store, links, k("a")); // Usage over the Conversation
    unwatch(links, k("a"));
    expect(sockets.last.commandsOf("unsubscribe")).toHaveLength(0);
    unwatch(links, k("a"));
    expect(sockets.last.commandsOf("unsubscribe")).toHaveLength(1);
    off();
  });

  it("the count never goes below none: extra unwatches do not cancel a later watch", () => {
    const { sockets, off } = rig();
    watch(store, links, k("a"));
    unwatch(links, k("a"));
    unwatch(links, k("a")); // one too many
    watch(store, links, k("a"));
    watch(store, links, k("a"));
    unwatch(links, k("a")); // one screen is still there
    expect(sockets.last.commandsOf("unsubscribe")).toHaveLength(1);
    off();
  });
});
