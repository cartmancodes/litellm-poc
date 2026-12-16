// When the Live Activity is started, updated or ended while the app is in front: the rule
// src/activity.ts follows each time it brings the activity up to date. Pure: the controller keeps
// the clock, the timers and the native calls.
import { ACTIVITY_STATE_FIELDS, type ActivityKind, type ActivityState } from "../modules/octet-live";
import { IDLE_END_MS } from "./activityModel";

/** What the rule reads. */
export interface DriveInput {
  /** What the activity would show now. */
  kind: ActivityKind;
  /** What it would show differs from what it was last given (`stateKey`). */
  keyChanged: boolean;
  /** Shown again even with nothing changed (coming back to the app, the entries written again). */
  forced: boolean;
  /** An activity the app started or took over may still run. */
  live: boolean;
  /** The last activity ended or was dismissed, and none is live since. */
  dismissed: boolean;
  /** When every session last went idle; null when not known. */
  idleSince: number | null;
  now: number;
}

/** What to do: the native call to make (none for null), and, while a live activity shows that all
 * is done, how long from now until it is looked at again to end it. */
export interface DriveDecision {
  call: "start" | "update" | "end" | null;
  endIn: number | null;
}

/** A change starts an activity, or updates the live one. Forced shows a live activity again, but
 * starts no new one over one the user dismissed: only a change does. Once all is done, only a live
 * activity is touched: updated on a change, and ended `IDLE_END_MS` after every session went idle
 * (with no idle time known, counted from now). */
export function decideDrive({ kind, keyChanged, forced, live, dismissed, idleSince, now }: DriveInput): DriveDecision {
  const changed = keyChanged || (forced && (live || !dismissed));
  if (kind !== "done") return { call: changed ? (live ? "update" : "start") : null, endIn: null };
  if (!live) return { call: null, endIn: null };
  const endAt = (idleSince ?? now) + IDLE_END_MS;
  if (now >= endAt) return { call: "end", endIn: null };
  return { call: changed ? "update" : null, endIn: endAt - now };
}

const STATE_FIELDS = Object.keys(ACTIVITY_STATE_FIELDS) as (keyof ActivityState)[];

/** What a content state shows, as one string: every field of it, in order, one to a line; two that
 * show the same are equal. */
export const stateKey = (s: ActivityState): string => STATE_FIELDS.map((field) => s[field]).join("\n");
