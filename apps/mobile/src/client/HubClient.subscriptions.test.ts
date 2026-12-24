import { deliverBatch, delivered, event, eventSeqs, ready, rig, type Rig } from "../testing/clientRig";
import { PING_INTERVAL_MS, Refusal } from "./HubClient";

describe("resuming after a reconnect", () => {
  it("reconnects_resume_from_cursors_without_duplicates", () => {
    const r = rig();
    ready(r);
    r.client.subscribe("s1");
    r.client.subscribe("s2");
    const first = r.sockets.last;
    expect(first.commandsOf("subscribe").map((c) => [c.session, c.after])).toEqual([
      ["s1", undefined],
      ["s2", undefined],
    ]);

    first.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    for (const seq of [1, 2, 3]) first.receive(event("s1", "a", seq));
    first.receive({ type: "subscribed", session: "s2", from: "start", journals: ["x"] });
    first.receive(event("s2", "x", 7));
    first.receive(event("s1", "a", 3)); // seen twice
    deliverBatch(r);
    expect(eventSeqs(delivered(r))).toEqual(["a:1", "a:2", "a:3", "x:7"]);

    // The network drops; the client comes back and asks for each session after its cursor.
    first.drop();
    r.clock.advance(500);
    const second = r.sockets.last;
    expect(second).not.toBe(first);
    second.open();
    expect(second.commands().map((c) => c.type)).toEqual(["hello", "subscribe", "subscribe"]);
    second.receive({ type: "welcome", device: "iPhone" });
    expect(second.commandsOf("subscribe").map((c) => [c.session, c.after])).toEqual([
      ["s1", { journal: "a", seq: 3 }],
      ["s2", { journal: "x", seq: 7 }],
    ]);

    // The hub replays after the cursor, but a record it sends twice, or an overlap, is dropped.
    second.receive({ type: "subscribed", session: "s1", from: "cursor", journals: ["a"] });
    second.receive(event("s1", "a", 3));
    second.receive(event("s1", "a", 4));
    second.receive(event("s1", "a", 4));
    second.receive({ type: "subscribed", session: "s2", from: "cursor", journals: ["x", "y"] });
    second.receive(event("s2", "y", 1));
    second.receive(event("s2", "x", 8)); // the old journal's last words arrive once
    second.receive(event("s2", "x", 8));
    r.batches.length = 0;
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toContain("subscribed");
    expect(eventSeqs(delivered(r))).toEqual(["a:4", "y:1", "x:8"]);

    // After the journal rolled over, the cursor is the newest journal's.
    second.drop();
    r.clock.advance(r.clock.delays[0] ?? 0); // the reconnect wait
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(r.sockets.last.commandsOf("subscribe").map((c) => [c.session, c.after])).toEqual([
      ["s1", { journal: "a", seq: 4 }],
      ["s2", { journal: "y", seq: 1 }],
    ]);
  });

  it("an unsubscribed session is not resumed and its stray events are dropped", () => {
    const r = rig();
    ready(r);
    r.client.subscribe("s1");
    r.client.unsubscribe("s1");
    expect(r.sockets.last.commandsOf("unsubscribe").map((c) => c.session)).toEqual(["s1"]);
    r.sockets.last.receive(event("s1", "a", 1));
    deliverBatch(r);
    expect(eventSeqs(delivered(r))).toEqual([]);
    r.sockets.last.drop();
    r.clock.advance(500);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(r.sockets.last.commandsOf("subscribe")).toEqual([]);
  });

  it("subscribing while offline sends right behind the hello, with a persisted cursor", () => {
    const r = rig({ cursors: { s1: { journal: "a", seq: 9 } } });
    r.client.subscribe("s1");
    r.client.start();
    expect(r.sockets.last.commandsOf("subscribe")).toEqual([]);
    r.sockets.last.open();
    expect(r.sockets.last.commandsOf("subscribe")[0]).toMatchObject({ session: "s1", after: { journal: "a", seq: 9 } });
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(1);
    r.sockets.last.receive(event("s1", "a", 9));
    deliverBatch(r);
    expect(eventSeqs(delivered(r))).toEqual([]);
  });

  it("a fresh subscribe ignores the saved cursor", () => {
    const r = rig({ cursors: { s1: { journal: "a", seq: 9 } } });
    ready(r);
    r.client.subscribe("s1", true);
    expect(r.sockets.last.commandsOf("subscribe")[0]?.after).toBeUndefined();
    r.sockets.last.receive(event("s1", "a", 1));
    deliverBatch(r);
    expect(eventSeqs(delivered(r))).toEqual(["a:1"]);
  });

  it("a_subscribed_reset_clears_the_cursor", () => {
    const r = rig();
    ready(r);
    r.client.subscribe("s1");
    const socket = r.sockets.last;
    socket.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    socket.receive(event("s1", "a", 1));
    socket.receive(event("s1", "a", 2));
    deliverBatch(r);
    r.batches.length = 0;

    // The hub did not know the cursor (its journals were rotated): it replays from the start.
    socket.drop();
    r.clock.advance(500);
    const next = r.sockets.last;
    next.open();
    next.receive({ type: "welcome", device: "iPhone" });
    expect(next.commandsOf("subscribe")[0]?.after).toEqual({ journal: "a", seq: 2 });
    next.receive({ type: "subscribed", session: "s1", from: "start", journals: ["b"] });
    next.receive(event("s1", "b", 1));
    next.receive(event("s1", "a", 1)); // seq 1 of "a" again: new after a reset
    deliverBatch(r);

    // The consumer sees the reset, in order, before the replay it should replace the transcript with.
    expect(delivered(r).flatMap((f) => (f.type === "subscribed" ? [`${f.from}`] : f.type === "event" ? [`${f.journal}:${f.seq}`] : [f.type]))).toEqual([
      "start",
      "b:1",
      "a:1",
    ]);
    expect(r.client.cursorsNow()).toEqual({ s1: { journal: "a", seq: 1 } });

    // The cursor was cleared, not carried over: a reset with no events leaves none.
    next.receive({ type: "subscribed", session: "s1", from: "start", journals: ["b"] });
    deliverBatch(r);
    expect(r.client.cursorsNow()).toEqual({});
    next.drop();
    r.clock.advance(r.clock.delays[0] ?? 0); // the reconnect wait
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(r.sockets.last.commandsOf("subscribe")[0]?.after).toBeUndefined();
  });
});

describe("a subscribe's ack", () => {
  it("a subscribe's ack is not traffic: the batch gets the client's replayed mark in its place", () => {
    const r = rig();
    ready(r);
    r.client.subscribe("live");
    r.sockets.last.receive({ type: "subscribed", session: "live", from: "start", journals: ["j"] });
    r.sockets.last.receive(event("live", "j", 1));
    r.sockets.last.receive({ type: "ack", req: r.sockets.last.commandsOf("subscribe")[0]?.req, message: "ok" });
    deliverBatch(r);
    // The hub acks a subscribe after the replay's last record: the mark follows it, in order.
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions", "subscribed", "event", "replayed"]);
    expect(delivered(r)[3]).toEqual({ type: "replayed", session: "live" });
  });

  it("no replayed mark for a session no longer wanted", () => {
    const r = rig();
    ready(r);
    r.client.subscribe("live");
    const req = r.sockets.last.commandsOf("subscribe")[0]?.req;
    r.client.unsubscribe("live");
    r.sockets.last.receive({ type: "ack", req, message: "ok" });
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions"]);
  });
});

describe("subscribing again on a live connection", () => {
  /** Ready, subscribed to s1 with a:1..3 taken. */
  function live(): Rig {
    const r = rig();
    ready(r);
    r.client.subscribe("s1");
    r.sockets.last.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    for (const seq of [1, 2, 3]) r.sockets.last.receive(event("s1", "a", seq));
    deliverBatch(r);
    r.batches.length = 0;
    return r;
  }
  const lastReqOf = (r: Rig, type: string) => r.sockets.last.commandsOf(type).at(-1)?.req;

  it("a fresh subscribe unsubscribes first, drops stale events, and loses no replayed row", () => {
    const r = live();
    const socket = r.sockets.last;
    r.client.subscribe("s1", true);
    expect(socket.commands().at(-1)).toMatchObject({ type: "unsubscribe", session: "s1" });
    expect(socket.commandsOf("subscribe")).toHaveLength(1); // not yet

    // The old subscription's last live events, before its unsubscribe is answered.
    socket.receive(event("s1", "a", 500));
    socket.receive({ type: "subscribed", session: "s1", from: "cursor", journals: ["a"] });
    expect(socket.commandsOf("subscribe")).toHaveLength(1);

    socket.receive({ type: "ack", req: lastReqOf(r, "unsubscribe"), message: "ok" });
    expect(socket.commandsOf("subscribe")).toHaveLength(2);
    expect(socket.commandsOf("subscribe")[1]?.after).toBeUndefined();

    socket.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    for (const seq of [1, 2, 3, 4]) socket.receive(event("s1", "a", seq));
    deliverBatch(r);
    expect(delivered(r).map((f) => (f.type === "event" ? `${f.journal}:${f.seq}` : f.type))).toEqual([
      "subscribed",
      "a:1",
      "a:2",
      "a:3",
      "a:4",
    ]);
  });

  it("forget then subscribe waits for the ack and starts from the start", () => {
    const r = live();
    const socket = r.sockets.last;
    r.client.forget("s1");
    r.client.subscribe("s1");
    expect(socket.commandsOf("unsubscribe")).toHaveLength(1);
    expect(socket.commandsOf("subscribe")).toHaveLength(1);
    socket.receive(event("s1", "a", 500));
    socket.receive({ type: "ack", req: lastReqOf(r, "unsubscribe"), message: "ok" });
    expect(socket.commandsOf("subscribe")).toHaveLength(2);
    expect(socket.commandsOf("subscribe")[1]?.after).toBeUndefined();
    socket.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    socket.receive(event("s1", "a", 1));
    deliverBatch(r);
    expect(eventSeqs(delivered(r))).toEqual(["a:1"]);
  });

  it("unsubscribe then subscribe resumes after the cursor once the ack is in", () => {
    const r = live();
    const socket = r.sockets.last;
    r.client.unsubscribe("s1");
    r.client.subscribe("s1");
    socket.receive(event("s1", "a", 4)); // stale: dropped, and not remembered
    expect(socket.commandsOf("subscribe")).toHaveLength(1);
    socket.receive({ type: "ack", req: lastReqOf(r, "unsubscribe"), message: "ok" });
    expect(socket.commandsOf("subscribe")[1]?.after).toEqual({ journal: "a", seq: 3 });
    socket.receive({ type: "subscribed", session: "s1", from: "cursor", journals: ["a"] });
    socket.receive(event("s1", "a", 4));
    deliverBatch(r);
    expect(eventSeqs(delivered(r))).toEqual(["a:4"]);
  });

  it("an unsubscribe nobody wants subscribed again sends no subscribe", () => {
    const r = live();
    r.client.unsubscribe("s1");
    r.sockets.last.receive({ type: "ack", req: lastReqOf(r, "unsubscribe"), message: "ok" });
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(1);
  });

  it("a refused unsubscribe still lets the subscribe go", () => {
    const r = live();
    r.client.subscribe("s1", true);
    r.sockets.last.receive({ type: "refused", req: lastReqOf(r, "unsubscribe"), code: "invalid", reason: "x" });
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(2);
    deliverBatch(r);
    expect(delivered(r)).toEqual([]);
  });

  it("a reconnect during the wait subscribes once on the new connection", () => {
    const r = live();
    r.client.subscribe("s1", true);
    r.sockets.last.drop();
    r.clock.advance(500);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "p" });
    expect(r.sockets.last.commandsOf("unsubscribe")).toHaveLength(0);
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(1);
    expect(r.sockets.last.commandsOf("subscribe")[0]?.after).toBeUndefined();
  });

  it("subscribing to a session already live is a no-op", () => {
    const r = live();
    r.client.subscribe("s1");
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(1);
    expect(r.sockets.last.commandsOf("unsubscribe")).toHaveLength(0);
  });
});

describe("a refused subscribe", () => {
  function failing(r: Rig): [string, Refusal][] {
    const failed: [string, Refusal][] = [];
    r.client.onSubscribeFailed((session, refusal) => failed.push([session, refusal]));
    return failed;
  }
  const refuse = (r: Rig, code: string, nth: number) =>
    r.sockets.last.receive({
      type: "refused",
      req: r.sockets.last.commandsOf("subscribe")[nth]?.req,
      code,
      reason: `no: ${code}`,
    });

  it("is surfaced at once with its session for most codes, and not as traffic", () => {
    const r = rig();
    const failed = failing(r);
    ready(r);
    r.client.subscribe("gone");
    refuse(r, "unavailable", 0);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.[0]).toBe("gone");
    expect(failed[0]?.[1]).toBeInstanceOf(Refusal);
    expect(failed[0]?.[1]).toMatchObject({ code: "unavailable", message: "no: unavailable" });
    r.clock.advance(20_000); // short of the first ping
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(1); // no retry
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions"]);
    // The consumer can ask again.
    r.client.subscribe("gone");
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(2);
  });

  it.each(["rate_limited", "timeout"])("%s is retried three times 5 s apart, then surfaced", (code) => {
    const r = rig();
    const failed = failing(r);
    ready(r);
    r.client.subscribe("s1");
    for (let n = 0; n < 3; n++) {
      refuse(r, code, n);
      expect(failed).toHaveLength(0);
      // The keepalive started 50 ms before this (ready's flush), and has run 5 s per round since.
      const keepalive = PING_INTERVAL_MS - 50 - n * 5000;
      expect(r.clock.delays.filter((d) => d !== keepalive)).toEqual([5000]);
      r.clock.advance(4999);
      expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(n + 1);
      r.clock.advance(1);
      expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(n + 2);
    }
    refuse(r, code, 3);
    expect(failed.map(([session, refusal]) => [session, refusal.code])).toEqual([["s1", code]]);
    expect(r.clock.pending).toBe(1); // the keepalive; no retry timer is left
  });

  it("a retry that is accepted starts the count over", () => {
    const r = rig();
    const failed = failing(r);
    ready(r);
    r.client.subscribe("s1");
    refuse(r, "rate_limited", 0);
    r.clock.advance(5000);
    r.sockets.last.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    r.sockets.last.receive({ type: "ack", req: r.sockets.last.commandsOf("subscribe")[1]?.req, message: "ok" });
    r.client.subscribe("s1", true);
    r.sockets.last.receive({ type: "ack", req: r.sockets.last.commandsOf("unsubscribe")[0]?.req, message: "ok" });
    for (let n = 2; n < 5; n++) {
      refuse(r, "rate_limited", n);
      r.clock.advance(5000);
    }
    expect(failed).toHaveLength(0);
  });

  it("the retry timer is cancelled by stop, unsubscribe and a dropped link", () => {
    for (const cancel of [
      (r: Rig) => r.client.stop(),
      (r: Rig) => r.client.unsubscribe("s1"),
      (r: Rig) => r.client.forget("s1"),
      (r: Rig) => r.sockets.last.drop(),
    ]) {
      const r = rig();
      ready(r);
      r.client.subscribe("s1");
      refuse(r, "rate_limited", 0);
      expect(r.clock.delays).toContain(5000);
      cancel(r);
      r.clock.advance(5000);
      expect(r.sockets.all.at(-1)?.commandsOf("subscribe").length).toBeLessThanOrEqual(1);
    }
  });

  it("revoked on a subscribe unpairs and is not a subscribe failure", () => {
    const r = rig();
    const failed = failing(r);
    ready(r);
    r.client.subscribe("s1");
    refuse(r, "revoked", 0);
    expect(r.client.state).toBe("unpaired");
    expect(failed).toHaveLength(0);
  });
});

describe("subscribes follow hello", () => {
  const types = (r: Rig) => r.sockets.last.commands().map((c) => c.type);

  it("a first connect sends hello, then a subscribe for each wanted session, before any welcome", () => {
    const r = rig({ cursors: { s1: { journal: "a", seq: 9 } } });
    r.client.subscribe("s1");
    r.client.subscribe("s2");
    r.client.start();
    r.sockets.last.open();
    expect(types(r)).toEqual(["hello", "subscribe", "subscribe"]);
    expect(r.sockets.last.commandsOf("subscribe").map((c) => [c.session, c.after])).toEqual([
      ["s1", { journal: "a", seq: 9 }],
      ["s2", undefined],
    ]);
    // The welcome sends nothing more: those subscribes are this connection's.
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(types(r)).toEqual(["hello", "subscribe", "subscribe"]);
    expect(r.client.state).toBe("ready");
  });

  it("a reconnect and a return to the foreground each subscribe after their cursor before the welcome", () => {
    const r = rig();
    ready(r);
    r.client.subscribe("s1");
    r.sockets.last.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    r.sockets.last.receive(event("s1", "a", 1));
    deliverBatch(r);

    r.sockets.last.drop();
    r.clock.advance(500);
    r.sockets.last.open();
    expect(types(r)).toEqual(["hello", "subscribe"]);
    expect(r.sockets.last.commandsOf("subscribe")[0]?.after).toEqual({ journal: "a", seq: 1 });
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(types(r)).toEqual(["hello", "subscribe"]);

    r.client.stop();
    r.client.start();
    r.sockets.last.open();
    expect(types(r)).toEqual(["hello", "subscribe"]);
    expect(r.sockets.last.commandsOf("subscribe")[0]?.after).toEqual({ journal: "a", seq: 1 });
  });

  it("a session wanted between hello and welcome is subscribed at once", () => {
    const r = rig();
    r.client.start();
    r.sockets.last.open();
    expect(r.client.state).toBe("authenticating");
    r.client.subscribe("s1");
    expect(types(r)).toEqual(["hello", "subscribe"]);
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    expect(types(r)).toEqual(["hello", "subscribe"]);
  });

  it("no subscribe goes before hello, even from a listener of the authenticating state", () => {
    const r = rig();
    r.client.onState((state) => {
      if (state === "authenticating") r.client.subscribe("s1");
    });
    r.client.start();
    r.sockets.last.open();
    expect(types(r)).toEqual(["hello", "subscribe"]);
  });

  it("a listener that stops the client as it authenticates leaves no hello and nothing sendable behind", () => {
    const r = rig();
    let stopOnce = true;
    r.client.onState((state) => {
      if (state === "authenticating" && stopOnce) {
        stopOnce = false;
        r.client.stop();
      }
    });
    r.client.subscribe("s1");
    r.client.start();
    const first = r.sockets.last;
    first.open();
    expect(first.commands()).toEqual([]);
    r.client.start();
    r.client.subscribe("s2"); // not open yet: it waits for the hello
    r.sockets.last.open();
    expect(r.sockets.last.commands().map((c) => [c.type, c.session])).toEqual([
      ["hello", undefined],
      ["subscribe", "s1"],
      ["subscribe", "s2"],
    ]);
  });

  it("a request still waits for the welcome", async () => {
    const r = rig();
    r.client.subscribe("s1");
    r.client.start();
    r.sockets.last.open();
    await expect(r.client.request({ type: "prompt", session: "s1", text: "hi" })).rejects.toMatchObject({ code: "unsent" });
    expect(types(r)).toEqual(["hello", "subscribe"]);
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    void r.client.request({ type: "prompt", session: "s1", text: "hi" }).catch(() => undefined);
    expect(types(r)).toEqual(["hello", "subscribe", "prompt"]);
  });

  it("a subscribe sent before the welcome is tracked as one sent after it", () => {
    const r = rig();
    r.client.subscribe("s1");
    r.client.start();
    const socket = r.sockets.last;
    socket.open();
    const req = socket.commandsOf("subscribe")[0]?.req;
    // The hub may write the replay's first frames before its welcome.
    socket.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    socket.receive(event("s1", "a", 1));
    socket.receive({ type: "welcome", device: "iPhone" });
    socket.receive(event("s1", "a", 2));
    socket.receive({ type: "ack", req, message: "ok" });
    deliverBatch(r);
    expect(delivered(r).map((f) => (f.type === "event" ? `${f.journal}:${f.seq}` : f.type))).toEqual([
      "subscribed",
      "a:1",
      "a:2",
      "replayed",
    ]);
    // It is live: a fresh subscribe unsubscribes it first.
    r.client.subscribe("s1", true);
    expect(socket.commands().at(-1)).toMatchObject({ type: "unsubscribe", session: "s1" });
  });

  it("a subscribe refused rate_limited before the welcome is retried as one after it", () => {
    const r = rig();
    const failed: string[] = [];
    r.client.onSubscribeFailed((session) => failed.push(session));
    r.client.subscribe("s1");
    r.client.start();
    r.sockets.last.open();
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("subscribe")[0]?.req, code: "rate_limited", reason: "slow" });
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    r.clock.advance(5000);
    expect(r.sockets.last.commandsOf("subscribe")).toHaveLength(2);
    expect(failed).toEqual([]);
  });

  it("a hello the hub refuses and closes on leaves nothing subscribed, and the next connect subscribes again", () => {
    const r = rig();
    r.client.subscribe("s1");
    r.client.start();
    const first = r.sockets.last;
    first.open();
    expect(first.commands().map((c) => c.type)).toEqual(["hello", "subscribe"]);
    // The hub refuses the hello and closes: the subscribe behind it is never answered.
    first.receive({ type: "refused", req: first.commandsOf("hello")[0]?.req, code: "invalid", reason: "no" });
    first.drop();
    deliverBatch(r);
    expect(delivered(r).filter((f) => f.type === "subscribed" || f.type === "event" || f.type === "replayed")).toEqual([]);
    expect(r.client.state).toBe("offline");

    r.clock.advance(500);
    const second = r.sockets.last;
    expect(second).not.toBe(first);
    second.open();
    // A clean start: one subscribe, no unsubscribe of a subscription the last connection never had.
    expect(second.commands().map((c) => c.type)).toEqual(["hello", "subscribe"]);
    second.receive({ type: "welcome", device: "iPhone" });
    r.client.subscribe("s1");
    expect(second.commands().map((c) => c.type)).toEqual(["hello", "subscribe"]);
  });

  it("a hello refused unpaired after subscribes went shows nothing as subscribed", () => {
    const r = rig();
    const failed: string[] = [];
    r.client.onSubscribeFailed((session) => failed.push(session));
    r.client.subscribe("s1");
    r.client.start();
    const socket = r.sockets.last;
    socket.open();
    socket.receive({ type: "refused", req: socket.commandsOf("hello")[0]?.req, code: "unpaired", reason: "Unknown device" });
    expect(r.client.state).toBe("unpaired");
    // Whatever the closing socket still carries is not taken.
    socket.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    deliverBatch(r);
    expect(delivered(r)).toEqual([]);
    expect(failed).toEqual([]);
    expect(r.clock.pending).toBe(0);
  });
});
