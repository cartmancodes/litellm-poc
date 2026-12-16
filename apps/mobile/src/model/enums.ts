// The protocol's closed sets, as values, to check what the hub sends against. protocol.ts is
// generated and has them only as types; the `Missing` checks fail the build if one grows.
import type { Engine, Mode, Phase } from "../protocol";

export const ENGINES = ["antigravity", "claude", "codex", "demo", "opencode"] as const satisfies readonly Engine[];
export const MODES = ["ask", "accept-edits", "auto", "full-access"] as const satisfies readonly Mode[];
export const PHASES = ["connecting", "idle", "running", "stopped"] as const satisfies readonly Phase[];

/** The engines New session offers, in the order its chip cycles: every engine but the demo. */
const STARTABLE = ["claude", "codex", "opencode", "antigravity"] as const satisfies readonly Engine[];
export const STARTABLE_ENGINES: readonly Engine[] = STARTABLE;
/** The modes a tap cycles through: full access has its own guarded flow, so it is never one. */
export const PLAIN_MODES: readonly Mode[] = ["ask", "accept-edits", "auto"];

// Each of these is `never` while the list above is complete.
export type Missing = [Exclude<Engine, (typeof ENGINES)[number]>, Exclude<Mode, (typeof MODES)[number]>, Exclude<Phase, (typeof PHASES)[number]>];
export const NOTHING_MISSING: Missing extends [never, never, never] ? true : false = true;

// `"demo"` is the one engine New session does not offer; a new engine fails here until it is listed
// in STARTABLE_ENGINES or left out on purpose, here.
// Checked on the literal list: `STARTABLE_ENGINES` is widened to `Engine`.
export const ONLY_DEMO_NOT_STARTABLE: Exclude<Engine, (typeof STARTABLE)[number]> extends "demo" ? true : false = true;

/** `x` when it is one of `list`, else null. */
export function member<T extends string>(list: readonly T[], x: unknown): T | null {
  return typeof x === "string" && (list as readonly string[]).includes(x) ? (x as T) : null;
}

/** A count from the hub: a non-negative whole number, at most `max`. */
export function count(x: unknown, max = 1_000_000): number {
  return typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(0, Math.floor(x))) : 0;
}
