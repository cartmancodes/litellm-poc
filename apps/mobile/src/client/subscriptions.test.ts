import type { Cursor, RefusalCode } from "../protocol";
import { FakeClock } from "../testing/fakes";
import { Cursors } from "./cursors";
import { Subscriptions } from "./subscriptions";
import type { BatchItem, Refusal } from "./types";

interface Sent {
  type: string;
  req: number;
  session?: unknown;
  after?: unknown;
}

interface Rig {
  subs: Subscriptions;
  clock: FakeClock;
  cursors: Cursors;
  /** The commands sent, each with the req it went as. */
  sent: Sent[];
  queued: BatchItem[];
  failed: [string, Refusal][];
  /** The link's hello has gone. */
  open: boolean;
  /** False is a socket that cannot take a command. */
  canSend: boolean;
}

function rig(saved: Record<string, Cursor> = {}): Rig {
  const clock = new FakeClock();
  const cursors = new Cursors(saved);
  let next = 1;
  const r: Rig = { subs: undefined as unknown as Subscriptions, clock, cursors, sent: [], queued: [], failed: [], open: true, canSend: true };
  r.subs = new Subscriptions({
    cursors,
    schedule: clock.schedule,
    open: () => r.open,
    send: (cmd) => {
      if (!r.canSend) return null;
      const req = next++;
      r.sent.push({ ...cmd, req });
      return req;
    },
    queue: (item) => r.queued.push(item),
    failed: (session, refusal) => r.failed.push([session, refusal]),
  });
  return r;
}

const sentOf = (r: Rig, type: string): Sent[] => r.sent.filter((c) => c.type === type);
/** The req of the `nth` command of `type` (the last, unless told). */
const reqOf = (r: Rig, type: string, nth = -1): number => {
  const req = sentOf(r, type).at(nth)?.req;
  if (req === undefined) throw new Error(`no ${type} was sent`);
  return req;
};
const refusal = (req: number, code: RefusalCode | null = "invalid") => ({ v: 1 as const, type: "refused" as const, req, code, reason: `no: ${code}` });

describe("Subscriptions", () => {
  it("a session wanted before the hello is subscribed right behind it, after its cursor", () => {
    const r = rig({ s1: { journal: "a", seq: 9 } });
    r.open = false;
    r.subs.want("s1", false);
    r.subs.want("s2", false);
    expect(r.sent).toEqual([]);
    r.open = true;
    r.subs.opened();
    expect(r.sent).toEqual([
      { type: "subscribe", session: "s1", after: { journal: "a", seq: 9 }, req: 1 },
      { type: "subscribe", session: "s2", req: 2 },
    ]);
  });

  it("a fresh want forgets the cursor first", () => {
    const r = rig({ s1: { journal: "a", seq: 9 } });
    r.subs.want("s1", true);
    expect(r.sent).toEqual([{ type: "subscribe", session: "s1", req: 1 }]);
    expect(r.cursors.cursor("s1")).toBeNull();
  });

  it("takes the frames of a session wanted and not settling, and no other", () => {
    const r = rig();
    expect(r.subs.takes("s1")).toBe(false);
    r.subs.want("s1", false);
    expect(r.subs.takes("s1")).toBe(true);
    r.subs.want("s1", true); // live: unsubscribes first
    expect(sentOf(r, "unsubscribe")).toHaveLength(1);
    expect(r.subs.takes("s1")).toBe(false);
    expect(r.subs.acked(reqOf(r, "unsubscribe"))).toBe(true);
    expect(r.subs.takes("s1")).toBe(true);
  });

  it("a want of a session already live sends nothing", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.want("s1", false);
    expect(r.sent.map((c) => c.type)).toEqual(["subscribe"]);
  });

  it("the ack of a subscribe hands on the replayed mark, unless the session is no longer wanted", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.want("s2", false);
    r.subs.drop("s2");
    expect(r.subs.acked(reqOf(r, "subscribe", 0))).toBe(true);
    expect(r.subs.acked(reqOf(r, "subscribe", 1))).toBe(true);
    expect(r.queued).toEqual([{ type: "replayed", session: "s1" }]);
    // An ack of a req it never sent is not its own.
    expect(r.subs.acked(999)).toBe(false);
  });

  it("the ack of an unsubscribe subscribes again a session still wanted, and only then", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.want("s1", true);
    r.subs.want("s1", false); // waits for the ack
    expect(sentOf(r, "subscribe")).toHaveLength(1);
    r.subs.acked(reqOf(r, "unsubscribe"));
    expect(sentOf(r, "subscribe")).toHaveLength(2);
    expect(sentOf(r, "subscribe")[1]).not.toHaveProperty("after");

    r.subs.drop("s1");
    r.subs.acked(reqOf(r, "unsubscribe"));
    expect(sentOf(r, "subscribe")).toHaveLength(2);
  });

  it("a session forgotten while settling is not subscribed again, and its cursor is gone", () => {
    const r = rig({ s1: { journal: "a", seq: 3 } });
    r.subs.want("s1", false);
    r.subs.drop("s1");
    r.subs.forget("s1"); // not wanted any more: no second unsubscribe
    expect(sentOf(r, "unsubscribe")).toHaveLength(1);
    expect(r.cursors.cursor("s1")).toBeNull();
    expect(r.subs.acked(reqOf(r, "unsubscribe"))).toBe(true);
    expect(sentOf(r, "subscribe")).toHaveLength(1);
    expect(r.subs.takes("s1")).toBe(false);
  });

  it("a session stays settling until every unsubscribe of it is answered", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.want("s1", true); // the first unsubscribe
    r.subs.opened(); // subscribes every wanted session, settling or not
    r.subs.drop("s1"); // the second unsubscribe
    expect(sentOf(r, "unsubscribe")).toHaveLength(2);
    r.subs.acked(reqOf(r, "unsubscribe", 0));
    r.subs.want("s1", false);
    expect(r.subs.takes("s1")).toBe(false); // the second is still out
    expect(sentOf(r, "subscribe")).toHaveLength(2);
    r.subs.acked(reqOf(r, "unsubscribe", 1));
    expect(r.subs.takes("s1")).toBe(true);
    expect(sentOf(r, "subscribe")).toHaveLength(3);
  });

  it("an unsubscribe that cannot be sent subscribes again at once", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.canSend = false;
    r.subs.want("s1", true);
    r.canSend = true;
    // Unsent, so not settling; the subscribe it tried went nowhere either.
    expect(r.sent.map((c) => c.type)).toEqual(["subscribe"]);
    expect(r.subs.takes("s1")).toBe(true);
    r.subs.want("s1", false);
    expect(r.sent.map((c) => c.type)).toEqual(["subscribe", "subscribe"]);
  });

  it("a refused subscribe is said at once for most codes, and is its own", () => {
    const r = rig();
    r.subs.want("s1", false);
    expect(r.subs.refused(refusal(reqOf(r, "subscribe"), "unavailable"))).toBe(true);
    expect(r.failed.map(([session, f]) => [session, f.code, f.message])).toEqual([["s1", "unavailable", "no: unavailable"]]);
    expect(r.clock.pending).toBe(0);
    // Wanted still: the consumer may ask again, and it goes.
    expect(r.subs.takes("s1")).toBe(true);
    r.subs.want("s1", false);
    expect(sentOf(r, "subscribe")).toHaveLength(2);
  });

  it.each(["rate_limited", "timeout"] as const)("a %s subscribe is retried three times 5 s apart, then said", (code) => {
    const r = rig();
    r.subs.want("s1", false);
    for (let n = 0; n < 3; n++) {
      r.subs.refused(refusal(reqOf(r, "subscribe"), code));
      expect(r.failed).toEqual([]);
      expect(r.clock.delays).toEqual([5_000]);
      r.clock.advance(4_999);
      expect(sentOf(r, "subscribe")).toHaveLength(n + 1);
      r.clock.advance(1);
      expect(sentOf(r, "subscribe")).toHaveLength(n + 2);
    }
    r.subs.refused(refusal(reqOf(r, "subscribe"), code));
    expect(r.failed.map(([session, f]) => [session, f.code])).toEqual([["s1", code]]);
    expect(r.clock.pending).toBe(0);
  });

  it("a subscribe the hub takes starts its retry count over", () => {
    const r = rig();
    r.subs.want("s1", false);
    for (let n = 0; n < 2; n++) {
      r.subs.refused(refusal(reqOf(r, "subscribe"), "rate_limited"));
      r.clock.advance(5_000);
    }
    r.subs.replaying("s1");
    for (let n = 0; n < 3; n++) {
      r.subs.refused(refusal(reqOf(r, "subscribe"), "rate_limited"));
      r.clock.advance(5_000);
    }
    expect(r.failed).toEqual([]);
  });

  it("a retry waits for a link whose hello has gone, and is dropped with the session", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.refused(refusal(reqOf(r, "subscribe"), "rate_limited"));
    r.open = false;
    r.clock.advance(5_000);
    expect(sentOf(r, "subscribe")).toHaveLength(1);

    r.open = true;
    r.subs.want("s1", false);
    r.subs.refused(refusal(reqOf(r, "subscribe"), "rate_limited"));
    r.subs.drop("s1");
    expect(r.clock.pending).toBe(0);
  });

  it("an unpairing refusal of a subscribe is its own, and no failure", () => {
    for (const code of ["unpaired", "revoked"] as const) {
      const r = rig();
      r.subs.want("s1", false);
      expect(r.subs.refused(refusal(reqOf(r, "subscribe"), code))).toBe(true);
      expect(r.failed).toEqual([]);
      expect(r.clock.pending).toBe(0);
    }
  });

  it("a refused unsubscribe settles the session as its ack does; any other refusal is not its own", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.want("s1", true);
    expect(r.subs.refused(refusal(reqOf(r, "unsubscribe")))).toBe(true);
    expect(sentOf(r, "subscribe")).toHaveLength(2);
    expect(r.failed).toEqual([]);
    expect(r.subs.refused(refusal(999))).toBe(false);
    expect(r.subs.refused(refusal(0, "unpaired"))).toBe(false);
  });

  it("reset forgets what was in flight and cancels the retries, and keeps what is wanted", () => {
    const r = rig();
    r.subs.want("s1", false);
    r.subs.want("s2", false);
    r.subs.want("s2", true); // s2 settling
    r.subs.refused(refusal(reqOf(r, "subscribe", 0), "rate_limited"));
    expect(r.clock.pending).toBe(1);
    const before = r.sent.length;
    r.subs.reset();
    expect(r.clock.pending).toBe(0);
    // Answers to the old connection's commands are not its own any more.
    expect(r.subs.acked(reqOf(r, "unsubscribe"))).toBe(false);
    expect(r.subs.takes("s2")).toBe(true);
    expect(r.sent).toHaveLength(before);
    r.subs.opened();
    expect(r.sent.slice(before).map((c) => [c.type, c.session])).toEqual([
      ["subscribe", "s1"],
      ["subscribe", "s2"],
    ]);
  });
});
