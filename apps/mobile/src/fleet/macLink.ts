// One pairing's link: its client, what it feeds the store, and the state of its push registration
// (which push.ts sends).
import type { HubClient } from "../client/HubClient";
import type { Coalescer } from "../coalesce";
import type { Links, Pairing } from "../macs";
import { dropPushRegistration, onTokenChange } from "../notifications";
import { connectStore, type OctetStore } from "../store";
import type { Schedule } from "../util/schedule";
import { settleOnce } from "../util/settle";

/** One paired Mac, as screens show it. Its link's state is the store's (`useLinkState`, `useTried`):
 * kept in one place, so no screen can read two that disagree. */
export interface MacInfo {
  /** The phone's id for the pairing: every key of the Mac's sessions starts `<id>/`. */
  id: string;
  macName: string;
  /** The Mac's channel id: what names it outside the app (a push, the Island). */
  channel: string;
  /** The relay the Mac is reached through, as the pairing link gave it (`host` or `host:port`):
   * shown, and never what tells one Mac from another. */
  relay: string;
}

/** What screens show of `pairing`. */
export function macInfoOf(pairing: Pairing): MacInfo {
  const relay = /^wss?:\/\/([^/]*)\/$/.exec(pairing.relay)?.[1] ?? pairing.relay;
  return { id: pairing.id, macName: pairing.macName, channel: pairing.channel, relay };
}

/** How long turning notifications on or off waits for a connection that is coming back. */
const READY_WAIT_MS = 8_000;
/** How long unpair leaves the connection open for the Mac to hear "notifications off". */
const GOODBYE_MS = 2_000;

/** What a link needs of the Fleet that owns it. */
export interface LinkHost {
  readonly store: OctetStore;
  readonly coalescer: Coalescer;
  /** Every Mac's client, as the Fleet has them at each call. */
  readonly links: Links;
  readonly schedule: Schedule;
  /** Registers this phone's push token with the link's Mac, as notifications are (see
   * `PushRegistrar.syncLink`), in its turn after every push job before it, of whichever Mac. */
  syncPush(link: MacLink): Promise<void>;
  /** The link's push notice changed. */
  changed(link: MacLink): void;
  /** The Mac refused this phone's key as unpaired or revoked. */
  unpaired(link: MacLink): void;
}

/**
 * One pairing: its client, its private key in the keychain, and its push registration (sent after
 * each ready, on a token rotation, and when notifications are turned on or off, by the Fleet's
 * `PushRegistrar`), with the notice of the last one that did not work. What it feeds the store is
 * keyed by its id.
 */
export class MacLink {
  /** Why this Mac did not take the push registration; null when the last one worked. */
  pushNotice: string | null = null;
  /** Turning notifications off did not reach this Mac: it is told on its next ready. */
  owesOff = false;
  /** Released: whatever answers come for it now are for a pairing that is gone. */
  gone = false;
  private shown: MacInfo;
  private detach: (() => void) | null = null;
  /** The `whenReady` calls waiting: each ends false at `release`. */
  private readonly waiters = new Set<(ready: boolean) => void>();

  constructor(
    private readonly host: LinkHost,
    public pairing: Pairing,
    readonly client: HubClient,
  ) {
    this.shown = this.describe();
  }

  get id(): string {
    return this.pairing.id;
  }

  /** What screens show of it; the same object until it is renamed. */
  info(): MacInfo {
    return this.shown;
  }

  rename(macName: string): void {
    this.pairing = { ...this.pairing, macName };
    this.shown = this.describe();
  }

  private describe(): MacInfo {
    return macInfoOf(this.pairing);
  }

  /** Feeds the store from the client, keyed by this Mac (its link's state included), and follows
   * its state for the push registration and a refused key, and the push token. */
  attach(): void {
    const { client } = this;
    const offStore = connectStore(this.host.store, client, { mac: this.id, links: this.host.links, coalescer: this.host.coalescer });
    const offState = client.onState((state) => {
      if (state === "unpaired") this.host.unpaired(this);
      else if (state === "ready") void this.host.syncPush(this);
    });
    // A rotated token while the link is down is sent by the next ready.
    const offToken = onTokenChange(() => {
      if (client.state === "ready") void this.host.syncPush(this);
    });
    this.detach = () => {
      offStore();
      offState();
      offToken();
    };
  }

  /** Stops feeding the store and following the client (the client is left as it is), and ends
   * every `whenReady` wait, false: a push waiting for this Mac gives up at once. */
  release(): void {
    this.gone = true;
    this.detach?.();
    this.detach = null;
    for (const done of [...this.waiters]) done(false);
  }

  /** Stops the client, but first, on a ready link, tells the Mac to forget this phone's Live
   * Activity tokens (`clear_activity`, so it neither starts nor updates an activity for a Mac the
   * phone no longer has) and "notifications off", and keeps the link until the Mac answers the
   * second or refuses it, or `GOODBYE_MS` pass. The hub answers in order, so an answer to the
   * second comes after the first was handled; the first's own answer, or refusal, changes nothing.
   * Nothing waits on it. If the Mac did not ack "notifications off" and `dropRegistration` (no
   * other Mac pushes to this phone), the phone drops its push registration instead, so that the
   * Mac's pushes bounce and it forgets the token. */
  goodbye(dropRegistration: boolean): void {
    const { client } = this;
    if (client.state !== "ready") {
      client.stop();
      if (dropRegistration) void dropPushRegistration();
      return;
    }
    let finished = false;
    let cancel = () => {};
    const finish = (heard: boolean) => {
      if (finished) return;
      finished = true;
      cancel();
      client.stop();
      if (!heard && dropRegistration) void dropPushRegistration();
    };
    cancel = this.host.schedule(() => finish(false), GOODBYE_MS);
    client.request({ type: "clear_activity" }).catch(() => undefined);
    client.request({ type: "register_push", token: null }).then(
      () => finish(true),
      () => finish(false),
    );
  }

  /** Resolves true when the client is ready, now or within `READY_WAIT_MS`; false when it is not. */
  whenReady(): Promise<boolean> {
    const { client } = this;
    if (client.state === "ready") return Promise.resolve(true);
    if (this.gone) return Promise.resolve(false);
    return settleOnce(this.host.schedule, READY_WAIT_MS, false, (finish) => {
      this.waiters.add(finish);
      const off = client.onState((state) => {
        if (state === "ready") finish(true);
        else if (state === "unpaired") finish(false);
      });
      return () => {
        this.waiters.delete(finish);
        off();
      };
    });
  }

  /** Sets why this Mac did not take the push registration (null: the last one worked), and tells
   * the Fleet when that changed. */
  notify(pushNotice: string | null): void {
    if (this.pushNotice === pushNotice) return;
    this.pushNotice = pushNotice;
    this.host.changed(this);
  }
}
