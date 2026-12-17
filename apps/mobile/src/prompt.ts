// What a prompt or steer may be before it is sent: the hub's limits, the words for refusing one
// that breaks them, and the slash rule; and what the prompt line says and cycles through: its
// placeholder, the send key's label and ⇧tab's next mode. Plain TypeScript, so a screen and the
// prompt line ask the same questions.
import { fitsFrame } from "./client/HubClient";
import { PLAIN_MODES } from "./model/enums";
import type { Mode } from "./protocol";
import { utf8Length } from "./util/utf8";

/** The hub's PROMPT_LIMIT: a prompt or steer longer than this many UTF-8 bytes is refused. */
export const PROMPT_LIMIT = 65_536;
export const TOO_LONG = "That's too long to send (64 KB max).";
export const SLASH_NOTE = "Slash commands run on the desk";

/** The approval demo, which the desk sends as a prompt (`APPROVAL_DEMO`,
 * crates/octet-engine/src/live/mod.rs, re-exported by octet-core). */
export const APPROVAL_DEMO = "/approval-demo";

/** A slash command, which only the terminal UI runs: the desk's own rule (`is_command_line`,
 * crates/octet-tui/src/input.rs), which the bridge applies to the phone's text too. The trimmed
 * text starts with `/`, is not the approval demo, and its first word names a command: one with
 * a `/` in it is a path ("/usr/lib is broken"), so the text is a prompt. */
export function isSlash(text: string): boolean {
  const line = text.trim();
  if (!line.startsWith("/") || line === APPROVAL_DEMO) return false;
  const first = line.split(/\s/, 1)[0] ?? "";
  return !first.slice(1).includes("/");
}

/** Whether `text` cannot be sent as a `kind` to `session`: more than `PROMPT_LIMIT` bytes, or a
 * frame the hub would not take (JSON escaping can grow a text within the limit past it). */
export function tooLong(text: string, kind: "prompt" | "steer", session: string): boolean {
  return utf8Length(text) > PROMPT_LIMIT || !fitsFrame({ type: kind, session, text });
}

/** The prompt's placeholder, by state (the spec's words). */
export const PLACEHOLDER = {
  approval: "Or say what to do instead",
  running: "Working… esc cancels",
  question: "Answer, or describe a change",
  idle: "Ask, describe a change, or /help",
} as const;

export function placeholderFor({ approval, running, question }: { approval: boolean; running: boolean; question: boolean }): string {
  if (approval) return PLACEHOLDER.approval;
  if (running) return PLACEHOLDER.running;
  if (question) return PLACEHOLDER.question;
  return PLACEHOLDER.idle;
}

/**
 * The mode after `current`: ask → accept-edits → auto → ask, keeping to the modes the session
 * offers (`offered`, from its catalog; null before the catalog, when all three are tried). From
 * full access it goes to the first. Null when there is no other mode to go to. Full access is
 * never in the cycle: it has its own guarded flow in the ▾ menu.
 */
export function nextMode(current: Mode, offered: readonly Mode[] | null): Mode | null {
  const cycle = PLAIN_MODES.filter((m) => offered === null || offered.includes(m));
  if (cycle.length === 0) return null;
  const next = cycle[(cycle.indexOf(current) + 1) % cycle.length];
  return next === undefined || next === current ? null : next;
}

/** What the send key says a return would do: run `command` (the slash menu's top match), else
 * steer a running Codex turn, else queue behind a running turn, else send. */
export function sendLabelOf({ command, steers, running }: { command: string | null; steers: boolean; running: boolean }): string {
  return command !== null ? `Run ${command}` : steers ? "Steer" : running ? "Queue" : "Send";
}
