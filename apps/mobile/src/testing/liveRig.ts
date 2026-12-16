// For the tests: the Live Activity's native module as the controller sees it (src/activity.ts),
// every call kept, and its events sent by hand; and the controller over two paired Macs, with the
// Fleet, the store and a clock of their own. Not imported by the app.
import * as SecureStore from "expo-secure-store";

import type { ActivityState, ActivityTokenEvent, DenyEvent, StartTokenEvent, Subscription, WidgetEntry } from "../../modules/octet-live";
import { LiveActivity, type LiveApi } from "../activity";
import { Fleet, tokenKeyOf } from "../fleet";
import type { SessionInfo } from "../protocol";
import { forgetSettings, saveSettings } from "../persist";
import { createOctetStore } from "../store";
import { settle } from "./async";
import { TOKEN } from "./builders";
import { FakeClock, Sockets, channelOf, pairingOf, phoneUrlOf, type FakeSocket } from "./fakes";

type Call = { what: "start" | "update" | "end" | "setEntries"; at: number; arg?: unknown };

export class FakeLive implements LiveApi {
  supported = true;
  /** `start` rejects, as it does with Live Activities turned off on the phone. */
  failStart = false;
  calls: Call[] = [];
  private readonly tokens = new Set<(e: ActivityTokenEvent) => void>();
  private readonly starts = new Set<(e: StartTokenEvent) => void>();
  private readonly denies = new Set<(e: DenyEvent) => void>();

  constructor(private readonly now: () => number = Date.now) {}

  isSupported = (): boolean => this.supported;
  start = async (state: ActivityState): Promise<void> => {
    this.calls.push({ what: "start", at: this.now(), arg: state });
    if (this.failStart) throw new Error("Live Activities are off");
  };
  update = async (state: ActivityState): Promise<void> => {
    this.calls.push({ what: "update", at: this.now(), arg: state });
  };
  end = async (): Promise<void> => {
    this.calls.push({ what: "end", at: this.now() });
  };
  setEntries = async (entries: Record<string, WidgetEntry>): Promise<void> => {
    this.calls.push({ what: "setEntries", at: this.now(), arg: entries });
  };
  addPushTokenListener = (fn: (e: ActivityTokenEvent) => void): Subscription => add(this.tokens, fn);
  addPushToStartTokenListener = (fn: (e: StartTokenEvent) => void): Subscription => add(this.starts, fn);
  addDenyListener = (fn: (e: DenyEvent) => void): Subscription => add(this.denies, fn);
  /** The Deny ids told settled, in order. */
  settledDenies: string[] = [];
  denySettled = (id: string): void => void this.settledDenies.push(id);
  /** How many times a background hand-over was told settled. */
  handOversSettled = 0;
  handOverSettled = (): void => void (this.handOversSettled += 1);

  /** ActivityKit hands over a running activity's token, or says it ended (null); `activity` is
   * its id, which the native module always names. */
  pushToken(token: string | null, activity: string): void {
    for (const fn of [...this.tokens]) fn({ token, activity });
  }
  /** ActivityKit hands over the push-to-start token. */
  pushToStartToken(token: string): void {
    for (const fn of [...this.starts]) fn({ token });
  }
  /** Deny is tapped in the widget. */
  deny(event: DenyEvent): void {
    for (const fn of [...this.denies]) fn(event);
  }
  /** How many listeners are added. */
  listening(): number {
    return this.tokens.size + this.starts.size + this.denies.size;
  }
  of(what: Call["what"]): Call[] {
    return this.calls.filter((c) => c.what === what);
  }
  /** Every start and update, in order. */
  shown(): Call[] {
    return this.calls.filter((c) => c.what === "start" || c.what === "update");
  }
}

function add<T>(set: Set<T>, fn: T): Subscription {
  set.add(fn);
  return { remove: () => void set.delete(fn) };
}

/** The two Macs' pairing ids. */
export const STUDIO = "m00000001";
export const MINI = "m00000002";
/** The two Macs, by the names their hubs go by, both reached through the one relay; outside the
 * app (the content state, the App Group, a Deny) each is named by its channel id. */
export const STUDIO_NAME = "studio";
export const MINI_NAME = "mini";
export const RELAY = "relay.example.test";
/** The address of the phone's sockets to the Mac `name`. */
export const urlOf = (name: string): string => phoneUrlOf(name, RELAY);

export interface LiveRigOptions {
  /** The Macs paired, by name, in order: studio, then mini. */
  macs?: string[];
  supported?: boolean;
  /** The app is launched now, the settings and the pairings still to be read: opened (`front`), or
   * by iOS in the background (`cold`). The test reads the pairings (`fleet.init()`) when it wants,
   * and readies the links itself. Without it, the app is in front with every link ready. */
  launch?: "front" | "cold";
}

/** Two Macs paired (studio, then mini), both links ready, and the controller over them; or, with
 * `launch`, the controller just started, nothing read yet. */
export async function rig({ macs = [STUDIO_NAME, MINI_NAME], supported = true, launch }: LiveRigOptions = {}) {
  const ids = [STUDIO, MINI];
  for (const i of macs.keys()) await SecureStore.setItemAsync(tokenKeyOf(ids[i] ?? ""), TOKEN);
  await saveSettings({
    deviceName: "iPhone",
    pairings: macs.map((name, i) => pairingOf(ids[i] ?? "", name, RELAY, { macName: name })),
  });
  const sockets = new Sockets();
  const clock = new FakeClock();
  const store = createOctetStore();
  const fleet = new Fleet({
    factory: () => sockets.factory,
    store,
    platform: "ios",
    clientOptions: { now: clock.now, schedule: clock.schedule, random: () => 1 },
  });
  const api = new FakeLive(clock.now);
  api.supported = supported;
  const live = new LiveActivity({ api, fleet, store, now: clock.now, schedule: clock.schedule });
  const socketOf = (host: string): FakeSocket => {
    const all = sockets.all.filter((s) => s.url === urlOf(host));
    const socket = all[all.length - 1];
    if (!socket) throw new Error(`no socket to ${host}`);
    return socket;
  };
  const ready = async (host: string) => {
    const socket = socketOf(host);
    socket.open();
    socket.receive({ type: "welcome", device: "iPhone" });
    await settle();
  };
  /** Mac `host` lists `list`; the batch is delivered. */
  const list = async (host: string, sessions: SessionInfo[]) => {
    socketOf(host).receive({ type: "sessions", sessions });
    clock.advance(50);
    await settle();
  };
  const advance = async (ms: number) => {
    clock.advance(ms);
    await settle();
  };
  /** The Mac acks every command of `type` it has not acked yet. */
  const ack = async (host: string, type: string) => {
    for (const c of socketOf(host).commandsOf(type)) socketOf(host).receive({ type: "ack", req: c.req, message: "ok" });
    await settle();
  };
  const r = { sockets, clock, store, fleet, api, live, socketOf, ready, list, advance, ack };
  if (launch !== undefined) {
    // A launch holds nothing yet: the settings are read from storage.
    forgetSettings();
    const front = launch === "front";
    fleet.setForeground(front);
    live.start();
    live.setForeground(front);
    return r;
  }
  fleet.setForeground(true);
  await fleet.init();
  live.start();
  live.setForeground(true);
  await settle();
  for (const host of macs) await ready(host);
  return r;
}

export type LiveRig = Awaited<ReturnType<typeof rig>>;

/** The two Macs' channel ids, as the Island names them; two sessions' hub ids. */
export const STUDIO_CHANNEL = channelOf(STUDIO_NAME);
export const MINI_CHANNEL = channelOf(MINI_NAME);
export const A = "101-1790000000";
export const B = "202-1790000000";

/** A Deny as the native side sends it: always with the request's own id (a UUID, a new one each tap). */
let taps = 0;
export const tap = (event: Omit<DenyEvent, "id">): DenyEvent => ({
  ...event,
  id: `6F9619FF-8B86-D011-B42D-00C04FC9${String(++taps).padStart(4, "0")}`,
});

export const approval = (id: number, command: string | null = "cargo test", action = "Run a command") => ({
  id,
  summary: { action, command, files: [], scope: "once" },
});
