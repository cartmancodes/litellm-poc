// What each Mac is told of the Live Activity, and when: the ActivityKit tokens for the Mac that
// drives the Island, `clear_activity` for every other, over a link that is up; a refusal for now
// tried once more; and, in the background, a new token handed to the owner over a background
// connection. src/activity.ts says what each Mac is to hold; this keeps track of what each took.
import type { ActivityFleet } from "./activity";
import { Refusal, type HubClient, type RequestBody } from "./client/HubClient";
import { sendTo } from "./send";
import type { Schedule } from "./util/schedule";

/** How long a register or clear the hub refused for now (`RETRIED`) waits before it is tried once more. */
export const REGISTER_RETRY_MS = 5_000;
/** The refusals that may pass: the hub was busy, rate-limited, or could not save. Any other is a
 * definite no, tried again only on the next change or connection. */
const RETRIED: ReadonlySet<string> = new Set(["rate_limited", "busy", "unavailable", "timeout"]);

export interface ActivityRegistrarOptions {
  fleet: ActivityFleet;
  schedule: Schedule;
  /** What Mac `mac` is to hold now; null while nothing is to be sent (the setting not read yet,
   * the controller stopped, or no token to register). */
  want: (mac: string) => RequestBody | null;
  /** The Mac a new token is handed over to in the background (the owner, while the activity is
   * wanted and a live activity's token is held); null for none. */
  handOverTo: () => string | null;
  inFront: () => boolean;
  /** A background hand-over settled (answered, refused or lost). */
  settled: () => void;
}

/**
 * Tells each Mac what it is to hold (`want`), unless it took that already or it is on its way. By
 * client: a Mac paired again is a new device to its hub, and a Mac unpaired while a request to it
 * is out takes nothing from that request's answer.
 */
export class ActivityRegistrar {
  /** What each link's Mac took (a registration, or `clear_activity`), and what is on its way to it.
   * Reset when the switch goes off, so every Mac is told again; and each launch tells each Mac that
   * isn't the owner once. */
  private told = new WeakMap<HubClient, string>();
  private telling = new WeakMap<HubClient, string>();
  /** What each link's Mac was last handed over in the background, answered or not: a hand-over is
   * tried once per Mac for a body, so nothing in the background tries it again and again. */
  private handedOver = new WeakMap<HubClient, string>();
  /** What each link's Mac refused for now and was given a second try at: one per body. */
  private readonly retried = new WeakMap<HubClient, string>();
  /** The second try waiting, by Mac. */
  private readonly retries = new Map<string, () => void>();
  /** Background hand-overs on their way: until none is, the native side keeps the app running. */
  private handing = 0;

  constructor(private readonly o: ActivityRegistrarOptions) {}

  /** Whether a background hand-over is on its way. */
  get handingOver(): boolean {
    return this.handing > 0;
  }

  syncAll(): void {
    for (const mac of this.o.fleet.links.macs()) this.sync(mac);
  }

  /** Tells Mac `mac` what it is to hold, over a link that is up, unless it has it already or it is
   * on its way: the tokens, for the owner while the Live Activity is wanted; `clear_activity` for
   * every other Mac, and for every Mac while it is off. A refusal for now (`RETRIED`: busy, rate
   * limited, not saved) is tried once more `REGISTER_RETRY_MS` on, if that Mac is still to hold
   * the same; any refusal, and a dropped link, is tried again on the next change, connection or
   * foreground. */
  sync(mac: string): void {
    const client = this.o.fleet.links.client(mac);
    if (!client || client.state !== "ready") return;
    const body = this.o.want(mac);
    if (body === null) return;
    const said = JSON.stringify(body);
    if (this.told.get(client) === said || this.telling.get(client) === said) return;
    this.telling.set(client, said);
    sendTo(this.o.fleet.links, mac, body)
      .then(
        () => {
          if (this.telling.get(client) === said) this.told.set(client, said);
          if (this.retried.get(client) === said) this.retried.delete(client);
        },
        (error: unknown) => {
          if (!(error instanceof Refusal) || !RETRIED.has(error.code) || this.retried.get(client) === said) return;
          this.retried.set(client, said);
          this.retryLater(mac);
        },
      )
      .finally(() => {
        if (this.telling.get(client) === said) this.telling.delete(client);
      });
  }

  /** In the background every link is closed: the new token goes to the owner (`handOverTo`), if
   * it lacks it, over a background connection (`Fleet.sendInBackground`), so its hub can update the
   * activity while the phone is away. Tried when the token comes, and again once the setting and
   * the pairings are read (a closed app that iOS launched in the background for it), at most once
   * for the same body. This needs iOS to give the app time in the background for the token, and
   * the phone unlocked (a Mac's private key is in the keychain, readable only then: a locked
   * phone's pairings have no link); without either the owner gets the token on the next
   * foreground. */
  handOver(): void {
    if (this.o.inFront()) return;
    const mac = this.o.handOverTo();
    if (mac === null) return;
    const body = this.o.want(mac);
    const client = this.o.fleet.links.client(mac);
    if (body === null || client === null) return;
    const said = JSON.stringify(body);
    if (this.told.get(client) === said || this.telling.get(client) === said || this.handedOver.get(client) === said) return;
    this.telling.set(client, said);
    this.handedOver.set(client, said);
    this.handing += 1;
    void this.o.fleet
      .sendInBackground(mac, body)
      .then((result) => {
        const now = this.o.fleet.links.client(mac);
        if (!now || this.telling.get(now) !== said) return;
        this.telling.delete(now);
        if (result === "acked") this.told.set(now, said);
        else this.sync(mac); // back in the foreground meanwhile: over the link
      })
      .finally(() => {
        this.handing -= 1;
        this.o.settled();
      });
  }

  /** Forgets what each Mac took, was told and was handed over, so every Mac is told again. A
   * second try that is waiting, and what was retried, are kept. */
  reset(): void {
    this.told = new WeakMap();
    this.telling = new WeakMap();
    this.handedOver = new WeakMap();
  }

  /** Cancels every second try that is waiting. */
  stop(): void {
    for (const cancel of this.retries.values()) cancel();
    this.retries.clear();
  }

  /** Syncs Mac `mac` again `REGISTER_RETRY_MS` from now: whatever it is to hold then, which a
   * newer registration may have given it already. */
  private retryLater(mac: string): void {
    this.retries.get(mac)?.();
    this.retries.set(
      mac,
      this.o.schedule(() => {
        this.retries.delete(mac);
        this.sync(mac);
      }, REGISTER_RETRY_MS),
    );
  }
}
