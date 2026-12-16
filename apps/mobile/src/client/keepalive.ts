// The link's keepalive: the channel's ping after a quiet spell, and the link taken for dead when
// neither its pong nor any frame comes back in time. HubClient arms it at the welcome, tells it of
// every frame and pong, and stops it when the socket goes.
import type { Schedule } from "../util/schedule";

/** While ready and quiet, the channel's ping goes out this often; with no answer within
 * `PING_TIMEOUT_MS` the link is dead. */
export const PING_INTERVAL_MS = 25_000;
export const PING_TIMEOUT_MS = 10_000;

export interface KeepaliveOptions {
  schedule: Schedule;
  now: () => number;
  /** Sends the channel's ping; false when it cannot (the link is dead). */
  ping: () => boolean;
  /** The link is dead: no pong and no frame in time, or a ping that could not go. */
  onDead: () => void;
}

/**
 * Pings when the link has been silent for a whole interval (counted from the arming, or the last
 * frame or pong, whichever is later). Any inbound frame is proof of life, so a link that spoke
 * since is not pinged yet, and one that spoke since a ping went out is not dead: a pong queued
 * behind a heavy replay is no reason to drop the link. A link silent for a whole interval with its
 * last ping unanswered is dead: the channel sends no second ping before the first's pong.
 */
export class Keepalive {
  private readonly o: KeepaliveOptions;
  /** The next ping, or the deadline of the one sent; at most one is ever armed. */
  private cancel: (() => void) | null = null;
  /** A ping awaits its pong. */
  private pinging = false;
  /** When a frame or pong last came in. */
  private lastHeard = 0;
  /** Counts `stop()`s: a deadline armed before the last stop does nothing. */
  private epoch = 0;

  constructor(o: KeepaliveOptions) {
    this.o = o;
  }

  /** Arms the next ping a whole interval on (at the welcome). */
  arm(): void {
    this.wait(PING_INTERVAL_MS);
  }

  /** A frame came in: the link is alive now. */
  heard(): void {
    this.lastHeard = this.o.now();
  }

  /** The hub answered the channel's ping: the link is alive, and the next ping is armed. A late
   * pong, after its deadline let the link stay, is still a sign of life. */
  ponged(): void {
    this.heard();
    if (!this.pinging) return;
    this.pinging = false;
    this.arm();
  }

  /** Leaves no timer, and forgets the ping that waits (at teardown). */
  stop(): void {
    this.cancel?.();
    this.cancel = null;
    this.pinging = false;
    this.epoch += 1;
  }

  /** How long the link has been silent: since its last frame or pong. */
  quietFor(): number {
    return this.o.now() - this.lastHeard;
  }

  /** Looks at the link after `delay`: pings it if it has been quiet a whole interval, else looks
   * again when it will have been. */
  private wait(delay: number): void {
    this.cancel?.();
    const epoch = this.epoch;
    this.cancel = this.o.schedule(() => {
      this.cancel = null;
      if (epoch !== this.epoch) return;
      const quiet = this.quietFor();
      if (quiet < PING_INTERVAL_MS) {
        this.wait(PING_INTERVAL_MS - quiet);
        return;
      }
      const sentAt = this.o.now();
      if (!this.o.ping()) {
        this.o.onDead(); // a channel that cannot ping is as good as dead
        return;
      }
      this.pinging = true;
      this.cancel = this.o.schedule(() => {
        this.cancel = null;
        if (epoch !== this.epoch) return;
        // It spoke since the ping: count the quiet from its last frame, not from now, so that a link
        // that went silent just after speaking is still found dead within ~25 s of that frame.
        if (this.lastHeard > sentAt) this.wait(Math.max(0, PING_INTERVAL_MS - this.quietFor()));
        else this.o.onDead();
      }, PING_TIMEOUT_MS);
    }, delay);
  }
}
