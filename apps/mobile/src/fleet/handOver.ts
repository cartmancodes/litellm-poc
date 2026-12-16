// Background sends: one command to one Mac over a connection of its own, for the app in the
// background (its links are closed), and the stop of every one under way to a Mac that goes.
import { Refusal, type HubClient, type RequestBody } from "../client/HubClient";
import type { Schedule } from "../util/schedule";
import { settleOnce } from "../util/settle";
import type { MacLink } from "./macLink";

/** How long a background connection (`Fleet.sendInBackground`) stays open, at most: well inside
 * the time iOS gives an app woken in the background. */
export const HAND_OVER_MS = 10_000;

/** What came of a background send: the Mac acked it; the Mac answered no (sending it again would
 * be refused again); or no answer is known (no answer in time, the link dropped or was never made,
 * the phone is unpaired there, the command could not be written). */
export type HandOverResult = "acked" | "refused" | "lost";

/** The refusals that are not the Mac's no: the phone's own (never sent, sent and no answer,
 * too long to write), the hub's `timeout` (a session that did not answer, a `lost` too), and an
 * unpaired phone, whose answer says nothing of the command. */
const NOT_THE_MACS_NO = new Set<Refusal["code"]>(["unsent", "lost", "too_large", "timeout", "unpaired", "revoked"]);

/** Whether `error` is the Mac's own refusal of the command. */
const refusedByMac = (error: unknown): boolean => error instanceof Refusal && !NOT_THE_MACS_NO.has(error.code);

/** The background sends under way, by Mac. */
export class HandOvers {
  /** Each send under way, by Mac: its stop. */
  private readonly handing = new Map<string, Set<() => void>>();

  constructor(private readonly schedule: Schedule) {}

  /**
   * Sends `body` to Mac `link` over the client `connect` makes for it alone: once it is ready,
   * `body`, then closed, once the Mac answers or after `HAND_OVER_MS`. An answer that comes after
   * the Mac was unpaired is for a pairing that is gone: `lost`.
   */
  send(link: Pick<MacLink, "id" | "gone">, connect: () => HubClient, body: RequestBody): Promise<HandOverResult> {
    return settleOnce<HandOverResult>(this.schedule, HAND_OVER_MS, "lost", (finish) => {
      const client = connect();
      let asked = false;
      const stops = this.handing.get(link.id) ?? new Set<() => void>();
      this.handing.set(link.id, stops);
      const ended = (result: HandOverResult) => finish(link.gone ? "lost" : result);
      const stop = () => ended("lost");
      stops.add(stop);
      const off = client.onState((state) => {
        if (state === "unpaired") ended("lost");
        if (state !== "ready" || asked) return;
        asked = true;
        client.request(body).then(
          () => ended("acked"),
          (error: unknown) => ended(refusedByMac(error) ? "refused" : "lost"),
        );
      });
      client.start();
      return () => {
        stops.delete(stop);
        if (stops.size === 0 && this.handing.get(link.id) === stops) this.handing.delete(link.id);
        off();
        client.stop();
      };
    });
  }

  /** Stops every background send to Mac `mac` that is under way: each resolves `lost`. */
  stop(mac: string): void {
    for (const stop of [...(this.handing.get(mac) ?? [])]) stop();
  }
}
