import { FakeClock } from "../testing/fakes";
import { Keepalive, PING_INTERVAL_MS, PING_TIMEOUT_MS } from "./keepalive";

interface Rig {
  keepalive: Keepalive;
  clock: FakeClock;
  /** When each ping went out, as the clock read. */
  pings: number[];
  /** How many times the link was found dead. */
  dead: number;
  /** False is a channel that failed: it cannot ping. */
  canPing: boolean;
  /** A ping waits for its pong: the channel, as the real one does, sends no second. */
  awaiting: boolean;
}

function rig(): Rig {
  const clock = new FakeClock();
  const r: Rig = { keepalive: undefined as unknown as Keepalive, clock, pings: [], dead: 0, canPing: true, awaiting: false };
  r.keepalive = new Keepalive({
    schedule: clock.schedule,
    now: clock.now,
    ping: () => {
      if (!r.canPing || r.awaiting) return false;
      r.awaiting = true;
      r.pings.push(clock.now());
      return true;
    },
    onDead: () => {
      r.dead += 1;
    },
  });
  return r;
}

/** The hub answers the ping. */
function pong(r: Rig): void {
  r.awaiting = false;
  r.keepalive.ponged();
}

/** A rig armed now, as at a welcome. */
function armed(): Rig {
  const r = rig();
  r.keepalive.arm();
  return r;
}

describe("Keepalive", () => {
  it("is idle until armed", () => {
    const r = rig();
    r.clock.advance(PING_INTERVAL_MS * 4);
    expect(r.pings).toEqual([]);
    expect(r.clock.pending).toBe(0);
  });

  it("pings after a whole interval of quiet, not before", () => {
    const r = armed();
    const start = r.clock.now();
    r.clock.advance(PING_INTERVAL_MS - 1);
    expect(r.pings).toEqual([]);
    r.clock.advance(1);
    expect(r.pings).toEqual([start + PING_INTERVAL_MS]);
    expect(r.dead).toBe(0);
  });

  it("a ping with no pong and no frame within its timeout is a dead link, said once", () => {
    const r = armed();
    r.clock.advance(PING_INTERVAL_MS + PING_TIMEOUT_MS - 1);
    expect(r.dead).toBe(0);
    r.clock.advance(1);
    expect(r.dead).toBe(1);
    expect(r.clock.pending).toBe(0);
    r.clock.advance(PING_INTERVAL_MS * 4);
    expect(r.dead).toBe(1);
  });

  it("a pong in time arms the next ping a whole interval after it", () => {
    const r = armed();
    r.clock.advance(PING_INTERVAL_MS + 5_000);
    pong(r);
    const pongAt = r.clock.now();
    r.clock.advance(PING_INTERVAL_MS - 1);
    expect(r.pings).toHaveLength(1);
    r.clock.advance(1);
    expect(r.pings).toEqual([pongAt - 5_000, pongAt + PING_INTERVAL_MS]);
    expect(r.dead).toBe(0);
  });

  it("heard pushes the next ping back: the quiet counts from the last frame", () => {
    const r = armed();
    r.clock.advance(10_000);
    r.keepalive.heard();
    const heardAt = r.clock.now();
    r.clock.advance(PING_INTERVAL_MS - 1);
    expect(r.pings).toEqual([]);
    r.clock.advance(1);
    expect(r.pings).toEqual([heardAt + PING_INTERVAL_MS]);
  });

  it("heard after a ping is proof of life: no dead link at the deadline, and dead a whole interval after the frame", () => {
    const r = armed();
    r.clock.advance(PING_INTERVAL_MS); // the ping goes out
    r.clock.advance(PING_TIMEOUT_MS - 1);
    r.keepalive.heard();
    const heardAt = r.clock.now();
    r.clock.advance(1); // the deadline passes
    expect(r.dead).toBe(0);
    r.clock.advance(heardAt + PING_INTERVAL_MS - r.clock.now() - 1);
    expect(r.dead).toBe(0);
    r.clock.advance(1);
    // The ping is still unanswered and the channel sends no second one: the link is dead.
    expect(r.pings).toHaveLength(1);
    expect(r.dead).toBe(1);
  });

  it("a pong with no ping out is only a sign of life", () => {
    const r = armed();
    r.clock.advance(10_000);
    r.keepalive.ponged();
    expect(r.clock.pending).toBe(1);
    expect(r.keepalive.quietFor()).toBe(0);
    r.clock.advance(PING_INTERVAL_MS);
    expect(r.pings).toHaveLength(1);
  });

  it("a ping that cannot go is a dead link at once", () => {
    const r = armed();
    r.canPing = false;
    r.clock.advance(PING_INTERVAL_MS);
    expect(r.pings).toEqual([]);
    expect(r.dead).toBe(1);
    expect(r.clock.pending).toBe(0);
  });

  it("stop leaves no timer, and nothing after it pings, re-arms or finds the link dead", () => {
    for (const at of [0, PING_INTERVAL_MS]) {
      const r = armed();
      r.clock.advance(at); // before the ping, then with its deadline waiting
      r.keepalive.stop();
      expect(r.clock.pending).toBe(0);
      r.keepalive.ponged();
      r.clock.advance(PING_INTERVAL_MS * 4);
      expect(r.clock.pending).toBe(0);
      expect(r.pings).toHaveLength(at === 0 ? 0 : 1);
      expect(r.dead).toBe(0);
    }
  });

  it("a deadline armed before a stop does nothing: a stop while the ping goes out finds no link dead", () => {
    const r = rig();
    let stopping = true;
    const keepalive = new Keepalive({
      schedule: r.clock.schedule,
      now: r.clock.now,
      ping: () => {
        if (stopping) keepalive.stop(); // the socket goes as the ping is written
        stopping = false;
        return true;
      },
      onDead: () => {
        r.dead += 1;
      },
    });
    keepalive.arm();
    r.clock.advance(PING_INTERVAL_MS + PING_TIMEOUT_MS * 4);
    expect(r.dead).toBe(0);
  });

  it("arming again replaces the timer: at most one is ever waiting", () => {
    const r = armed();
    r.clock.advance(5_000);
    r.keepalive.arm();
    expect(r.clock.pending).toBe(1);
    r.clock.advance(PING_INTERVAL_MS);
    expect(r.pings).toHaveLength(1);
  });

  it("quietFor counts from the last frame or pong", () => {
    const r = rig();
    r.keepalive.heard();
    r.clock.advance(7_000);
    expect(r.keepalive.quietFor()).toBe(7_000);
    r.keepalive.ponged();
    expect(r.keepalive.quietFor()).toBe(0);
  });
});
