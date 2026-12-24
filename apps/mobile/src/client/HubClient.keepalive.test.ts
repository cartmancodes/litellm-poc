import { deliverBatch, delivered, event, rig, type Rig } from "../testing/clientRig";
import { PING_INTERVAL_MS, PING_TIMEOUT_MS } from "./HubClient";

/** Walks the client to ready with no time passing, so the keepalive counts from the welcome. */
function welcomed(r: Rig): void {
  r.client.start();
  r.sockets.last.open();
  r.sockets.last.receive({ type: "welcome", device: "iPhone" });
}

/** The encrypted pings a socket has been sent. */
const pings = (socket: { pings: number }) => socket.pings;

describe("keepalive", () => {
  it("pings through the channel every 25 s while ready, and a pong keeps the link", () => {
    const r = rig();
    welcomed(r);
    const socket = r.sockets.last;
    r.clock.advance(PING_INTERVAL_MS - 1);
    expect(pings(socket)).toBe(0);
    r.clock.advance(1);
    expect(pings(socket)).toBe(1);
    // The liveness check is the channel's own: no command goes to the hub for it.
    expect(socket.commandsOf("ping")).toEqual([]);
    socket.pong();
    r.clock.advance(PING_TIMEOUT_MS + 1);
    expect(r.states.at(-1)).toBe("ready"); // answered in time
    r.clock.advance(PING_INTERVAL_MS - PING_TIMEOUT_MS - 1);
    expect(pings(socket)).toBe(2);
    expect(r.sockets.all).toHaveLength(1);
  });

  it("a_missed_ping_reconnects: no pong in 10 s is a dead link, with the request timeout's path", async () => {
    const r = rig();
    welcomed(r);
    r.client.subscribe("s1");
    const first = r.sockets.last;
    first.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    first.receive(event("s1", "a", 1));
    deliverBatch(r);
    r.clock.advance(PING_INTERVAL_MS - 50); // the flush above took 50 ms of the interval
    expect(pings(first)).toBe(1);
    const waiting = r.client.request({ type: "cancel", session: "s1" }).catch((e: unknown) => e);
    r.clock.advance(PING_TIMEOUT_MS - 1);
    expect(first.closed).toBe(false);
    r.clock.advance(1);
    expect(first.closed).toBe(true);
    expect(r.states.at(-1)).toBe("offline");
    await expect(waiting).resolves.toMatchObject({ code: "lost" });
    // The normal backoff, then a new socket that resumes after the cursor.
    r.clock.advance(500);
    expect(r.sockets.all).toHaveLength(2);
    const second = r.sockets.last;
    second.open();
    second.receive({ type: "welcome", device: "iPhone" });
    expect(second.commandsOf("subscribe").map((c) => [c.session, c.after])).toEqual([["s1", { journal: "a", seq: 1 }]]);
    // The new link pings on its own schedule.
    r.clock.advance(PING_INTERVAL_MS);
    expect(pings(second)).toBe(1);
  });

  it("a link that speaks just before the deadline and then goes quiet is found dead ~25 s after that frame", () => {
    const r = rig();
    welcomed(r);
    const socket = r.sockets.last;
    r.clock.advance(PING_INTERVAL_MS); // the ping goes out; its deadline is 10 s on
    r.clock.advance(PING_TIMEOUT_MS - 1);
    socket.receive({ type: "sessions", sessions: [] }); // any frame is proof of life, 1 ms before the deadline
    r.clock.advance(1); // the deadline passes: the next look counts from that frame, not from now
    r.clock.advance(PING_INTERVAL_MS - 2);
    expect(socket.closed).toBe(false);
    r.clock.advance(1);
    // 25 s of quiet after the frame with the ping still unanswered: the channel will not send
    // another, and the link is dead.
    expect(pings(socket)).toBe(1);
    expect(socket.closed).toBe(true);
    expect(r.states.at(-1)).toBe("offline");
  });

  it("a pong is a sign of life too: a link that answers its pings stays, however quiet", () => {
    const r = rig();
    welcomed(r);
    const socket = r.sockets.last;
    for (let i = 1; i <= 4; i++) {
      // Each ping goes out 25 s after the pong before it (the first, after the welcome), and is
      // answered 5 s later.
      r.clock.advance(PING_INTERVAL_MS - 1);
      expect(pings(socket)).toBe(i - 1);
      r.clock.advance(1);
      expect(pings(socket)).toBe(i);
      r.clock.advance(5_000);
      socket.pong();
    }
    expect(socket.closed).toBe(false);
    expect(r.states.at(-1)).toBe("ready");
  });

  it("is internal: no batch carries a pong, and a late pong after teardown is dropped", () => {
    const r = rig();
    welcomed(r);
    const first = r.sockets.last;
    r.clock.advance(PING_INTERVAL_MS);
    first.pong();
    deliverBatch(r);
    expect(delivered(r)).toEqual([]);
    r.clock.advance(PING_INTERVAL_MS);
    r.clock.advance(PING_TIMEOUT_MS); // missed: reconnects
    expect(first.closed).toBe(true);
    first.pong();
    deliverBatch(r);
    expect(delivered(r)).toEqual([]);
    expect(r.states.at(-1)).toBe("offline");
  });

  it("a socket that cannot ping is dead", () => {
    const r = rig();
    welcomed(r);
    const socket = r.sockets.last;
    jest.spyOn(socket, "ping").mockReturnValue(false);
    r.clock.advance(PING_INTERVAL_MS);
    expect(socket.closed).toBe(true);
    expect(r.states.at(-1)).toBe("offline");
  });

  it("after a missed ping a request is unsent, not lost", async () => {
    const r = rig();
    welcomed(r);
    r.clock.advance(PING_INTERVAL_MS + PING_TIMEOUT_MS);
    // The link is gone; a request now is unsent, not lost, and nothing rejected on its own.
    await expect(r.client.request({ type: "cancel", session: "s1" })).rejects.toMatchObject({ code: "unsent" });
  });

  it("no ping in the background: stop leaves no keepalive timer, and none runs until ready again", () => {
    const r = rig();
    welcomed(r);
    const socket = r.sockets.last;
    r.clock.advance(PING_INTERVAL_MS); // a ping and its deadline are waiting
    r.client.stop();
    expect(r.clock.pending).toBe(0);
    r.clock.advance(PING_INTERVAL_MS * 4);
    expect(pings(socket)).toBe(1);
    expect(r.sockets.all).toHaveLength(1);
    // Connecting again: no ping before the welcome.
    r.client.start();
    r.clock.advance(PING_INTERVAL_MS - 1);
    expect(pings(r.sockets.last)).toBe(0);
  });

  it("any inbound frame is proof of life: a pong that is slow behind a replay does not drop the link", () => {
    const r = rig();
    welcomed(r);
    r.client.subscribe("s1");
    const socket = r.sockets.last;
    socket.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    r.clock.advance(PING_INTERVAL_MS);
    expect(pings(socket)).toBe(1);
    // The replay streams on for 15 s, well past the ping's 10 s, with the pong still queued behind it.
    for (let seq = 1; seq <= 5; seq++) {
      r.clock.advance(3_000);
      socket.receive(event("s1", "a", seq));
    }
    expect(socket.closed).toBe(false);
    expect(r.states.at(-1)).toBe("ready");
    r.clock.advance(PING_TIMEOUT_MS); // the old deadline passes: the link spoke since the ping
    socket.pong(); // the late pong
    expect(socket.closed).toBe(false);
    // Silence from here on is dead again, a full interval and deadline later.
    r.clock.advance(PING_INTERVAL_MS + PING_TIMEOUT_MS);
    expect(pings(socket)).toBe(2);
    expect(socket.closed).toBe(true);
  });

  it("a listener that stops the client at ready leaves no keepalive to find a later link dead", () => {
    const r = rig();
    r.client.subscribe("s1");
    let stopping = true;
    r.client.onState((state) => {
      if (state !== "ready" || !stopping) return;
      stopping = false;
      r.client.stop();
    });
    welcomed(r);
    const first = r.sockets.last;
    expect(r.client.state).toBe("offline");
    // The subscribe went right behind the hello; nothing goes on the link once it is gone.
    expect(first.commands().map((c) => c.type)).toEqual(["hello", "subscribe"]);
    // A new link 12 s on, still in its handshake 25 s after the first welcome: its channel, not
    // yet open, cannot ping (as the secure socket's cannot).
    r.clock.advance(12_000);
    r.client.start();
    const second = r.sockets.last;
    jest.spyOn(second, "ping").mockReturnValue(false);
    expect(r.clock.delays).toEqual([15_000]); // only the new link's handshake timer
    r.clock.advance(PING_INTERVAL_MS - 12_000);
    expect(second.closed).toBe(false);
    expect(r.client.state).toBe("connecting");
    expect(r.clock.delays).toEqual([2_000]);
    // Its welcome comes in time, and its own keepalive starts from there.
    second.open();
    second.receive({ type: "welcome", device: "iPhone" });
    expect(r.sockets.all).toHaveLength(2);
    expect(r.client.state).toBe("ready");
  });

  it("a link that drops leaves no keepalive timer behind", () => {
    const r = rig();
    welcomed(r);
    r.sockets.last.drop();
    expect(r.clock.delays).toEqual([500]); // only the reconnect
  });
});
