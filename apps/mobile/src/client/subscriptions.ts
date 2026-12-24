// The client's subscriptions: the sessions wanted, the subscribes and unsubscribes in flight on
// this connection, and the retries of a refused subscribe. HubClient hands it the answers to its
// commands and asks it whose frames to take; it sends through HubClient's socket.
import type { RefusedFrame } from "../protocol";
import type { Schedule } from "../util/schedule";
import type { Cursors } from "./cursors";
import { isUnpaired, refusalOf, type BatchItem, type Refusal } from "./types";

/** A `rate_limited` or `timeout` refusal of a subscribe is retried this many times, this far apart. */
const SUBSCRIBE_RETRIES = 3;
const SUBSCRIBE_RETRY_MS = 5_000;

export interface SubscriptionsOptions {
  /** Where each session's stream has got to: a subscribe resumes after its cursor. */
  cursors: Cursors;
  schedule: Schedule;
  /** The socket can carry a subscribe: its hello has gone. The hub handles a connection's
   * frames in order, so a subscribe behind the hello is handled once the device is known; a
   * refused hello closes the connection, and the subscribes with it. */
  open: () => boolean;
  /** Sends a command whose answer is not awaited; its req, or null when unsent. */
  send: (cmd: { type: string } & Record<string, unknown>) => number | null;
  /** Hands an item to the batch: the replayed mark. */
  queue: (item: BatchItem) => void;
  /** A subscribe was refused for good. */
  failed: (session: string, refusal: Refusal) => void;
}

/**
 * Which sessions stream, on this connection and the next. A wanted session is subscribed after
 * its cursor as soon as the link's hello has gone, and again right behind every hello, without
 * waiting for the welcome. A session already subscribed on this connection is unsubscribed
 * before a fresh subscribe, and the new subscribe waits for that ack: the ack shares the hub's
 * FIFO outbox with live events, so no event of the old subscription can follow it, and until
 * then the session's frames are not taken.
 */
export class Subscriptions {
  private readonly o: SubscriptionsOptions;
  private readonly wanted = new Set<string>();
  /** Subscribe requests in flight: req -> session. */
  private readonly subscribeReqs = new Map<number, string>();
  /** Sessions with a subscribe sent on this connection and not since unsubscribed or refused. */
  private readonly live = new Set<string>();
  /** Unsubscribes awaiting their ack: req -> session. */
  private readonly settling = new Map<number, string>();
  /** The sessions `settling` holds, for `takes` at every frame. */
  private readonly settlingSessions = new Set<string>();
  private readonly retries = new Map<string, number>();
  private readonly retryTimers = new Map<string, () => void>();

  constructor(o: SubscriptionsOptions) {
    this.o = o;
  }

  /** Streams `session` (HubClient.subscribe): `fresh` forgets its cursor first. */
  want(session: string, fresh: boolean): void {
    if (fresh) {
      this.o.cursors.forget(session);
    }
    this.wanted.add(session);
    if (!this.o.open()) return;
    if (this.isSettling(session)) return; // the ack of the unsubscribe sends it
    this.cancelRetry(session);
    if (this.live.has(session)) {
      if (fresh) this.sendUnsubscribe(session);
      return;
    }
    this.sendSubscribe(session);
  }

  /** Stops streaming `session` (HubClient.unsubscribe). Its cursor is kept. */
  drop(session: string): void {
    if (!this.wanted.delete(session)) return;
    this.retries.delete(session);
    this.cancelRetry(session);
    if (this.o.open() && this.live.has(session)) this.sendUnsubscribe(session);
  }

  /** Stops streaming `session` and drops its cursor, for a session that ended. */
  forget(session: string): void {
    this.drop(session);
    this.o.cursors.forget(session);
  }

  /** The link's hello has gone: subscribes every wanted session, after its cursor. */
  opened(): void {
    for (const session of this.wanted) this.sendSubscribe(session);
  }

  /** Whether `session`'s frames are handed on: it is wanted, and no unsubscribe of it is out. */
  takes(session: string): boolean {
    return this.wanted.has(session) && !this.isSettling(session);
  }

  /** The hub took a subscribe of `session` (its `subscribed` came): a later refusal counts its
   * retries from zero. */
  replaying(session: string): void {
    this.retries.delete(session);
  }

  /** An `ack` (or `recent`) no request waited on. True when `req` was a subscribe's (its replay is
   * over: the replayed mark goes in the batch) or an unsubscribe's (the session may subscribe
   * again); false for a late answer to a request that timed out. */
  acked(req: number): boolean {
    const subscribed = this.subscribeReqs.get(req);
    if (subscribed === undefined) return this.settled(req);
    this.subscribeReqs.delete(req);
    this.retries.delete(subscribed);
    if (this.takes(subscribed)) this.o.queue({ type: "replayed", session: subscribed });
    return true;
  }

  /** A `refused` no request waited on. True when it was a subscribe's (said through `failed`, at
   * once or after the retries, unless it unpairs the phone) or an unsubscribe's (settled as an ack
   * is). */
  refused(frame: RefusedFrame): boolean {
    const session = this.subscribeReqs.get(frame.req);
    if (session === undefined) return this.settled(frame.req);
    this.subscribeReqs.delete(frame.req);
    this.live.delete(session);
    if (!isUnpaired(frame.code)) this.subscribeRefused(session, frame);
    return true;
  }

  /** The connection is gone: a new one has no subscriptions and nothing in flight. What is
   * wanted stays wanted. */
  reset(): void {
    this.subscribeReqs.clear();
    this.settling.clear();
    this.settlingSessions.clear();
    this.live.clear();
    this.retries.clear();
    for (const cancel of this.retryTimers.values()) cancel();
    this.retryTimers.clear();
  }

  private subscribeRefused(session: string, frame: RefusedFrame): void {
    const tries = this.retries.get(session) ?? 0;
    const transient = frame.code === "rate_limited" || frame.code === "timeout";
    if (transient && tries < SUBSCRIBE_RETRIES && this.wanted.has(session)) {
      this.retries.set(session, tries + 1);
      this.cancelRetry(session);
      this.retryTimers.set(
        session,
        this.o.schedule(() => {
          this.retryTimers.delete(session);
          const idle = !this.live.has(session) && !this.isSettling(session);
          if (this.o.open() && this.wanted.has(session) && idle) this.sendSubscribe(session);
        }, SUBSCRIBE_RETRY_MS),
      );
      return;
    }
    this.retries.delete(session);
    this.o.failed(session, refusalOf(frame));
  }

  private isSettling(session: string): boolean {
    return this.settlingSessions.has(session);
  }

  private cancelRetry(session: string): void {
    this.retryTimers.get(session)?.();
    this.retryTimers.delete(session);
  }

  /** An unsubscribe was answered (ack or refusal): subscribe again if the session is wanted. */
  private settled(req: number): boolean {
    const session = this.settling.get(req);
    if (session === undefined) return false;
    this.settling.delete(req);
    // Another unsubscribe of the same session may still be out: it stays settling until that is in.
    if (![...this.settling.values()].includes(session)) this.settlingSessions.delete(session);
    if (this.o.open() && this.wanted.has(session) && !this.isSettling(session)) {
      this.sendSubscribe(session);
    }
    return true;
  }

  private sendSubscribe(session: string): void {
    const after = this.o.cursors.cursor(session);
    const req = this.o.send(after ? { type: "subscribe", session, after } : { type: "subscribe", session });
    if (req === null) return;
    this.subscribeReqs.set(req, session);
    this.live.add(session);
  }

  private sendUnsubscribe(session: string): void {
    const req = this.o.send({ type: "unsubscribe", session });
    this.live.delete(session);
    if (req !== null) {
      this.settling.set(req, session);
      this.settlingSessions.add(session);
    } else if (this.wanted.has(session)) {
      this.sendSubscribe(session);
    }
  }
}
