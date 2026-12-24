// A `HubClient` on fake sockets and a fake clock, for the client's own tests: the rig, the walk to
// ready, and the frames and batches they look at. Not imported by the app.
import type { Cursor } from "../protocol";
import { HubClient, type BatchItem, type HubState } from "../client/HubClient";
import type { KeyPair } from "../client/noise";
import { FakeClock, Sockets, identityOf, testKey } from "./fakes";

/** The device key a rig's client pairs with, unless told otherwise. */
export const KEY = testKey();

export interface Rig {
  client: HubClient;
  sockets: Sockets;
  clock: FakeClock;
  states: HubState[];
  batches: BatchItem[][];
}

export function rig(
  opts: { key?: KeyPair | null; cursors?: Record<string, Cursor>; random?: () => number; background?: boolean; batchMs?: number } = {},
): Rig {
  const sockets = new Sockets();
  const clock = new FakeClock();
  const client = new HubClient({
    ...identityOf("mac", opts.key === undefined ? KEY : opts.key),
    factory: sockets.factory,
    now: clock.now,
    schedule: clock.schedule,
    random: opts.random ?? (() => 1),
    cursors: opts.cursors,
    ...(opts.background === undefined ? {} : { background: opts.background }),
    ...(opts.batchMs === undefined ? {} : { batchMs: opts.batchMs }),
  });
  const states: HubState[] = [];
  const batches: BatchItem[][] = [];
  client.onState((s) => states.push(s));
  client.onBatch((frames) => batches.push(frames));
  return { client, sockets, clock, states, batches };
}

/** Starts the client and walks it through hello to ready. */
export function ready(r: Rig): void {
  r.client.start();
  r.sockets.last.open();
  r.sockets.last.receive({ type: "welcome", device: "iPhone" });
  r.sockets.last.receive({ type: "sessions", sessions: [] });
  r.clock.advance(50); // the sessions frame goes out
}

export const event = (session: string, journal: string, seq: number, data = "x") => ({
  type: "event",
  session,
  journal,
  seq,
  event: { type: "text", data },
});

/** The batch window passes: what the client held is delivered. */
export const deliverBatch = (r: Rig) => r.clock.advance(50);
export const delivered = (r: Rig): BatchItem[] => r.batches.flat();
export const eventSeqs = (frames: BatchItem[]) =>
  frames.flatMap((f) => (f.type === "event" ? [`${f.journal}:${f.seq}`] : []));
