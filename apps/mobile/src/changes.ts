// What the Changes screen derives from the hub's `changes` and `diff` answers and from the
// session's view: a file's bar, the header's summary, the Checks and Branch cards, a diff's lines,
// which file a tool entry edited, and the commit sheet's words. Pure; the screen draws what these
// return.
import { label } from "./model/summary";
import { SHORT_CHARS, field } from "./model/text";
import type { ListedFile } from "./client/answers";
import type { Entry } from "./model/transcript";
import type { FileChange, FileStatus } from "./protocol";

/** Cells in a file's bar. */
export const BAR_CELLS = 5;

/** Accent cells in a file's bar: one per 8 lines changed, at least one and at most five. */
export function barCells(add: number, del: number): number {
  return Math.min(BAR_CELLS, Math.max(1, Math.ceil((add + del) / 8)));
}

/** The header's "N files · +a −d", or "no changes". Files past the listing count, but their
 * lines are only the Mac's. */
export function changeSummary(files: readonly FileChange[], more: number): string {
  const n = files.length + more;
  if (n === 0) return "no changes";
  let add = 0;
  let del = 0;
  for (const f of files) {
    add += f.add;
    del += f.del;
  }
  return `${n === 1 ? "1 file" : `${n} files`} · +${add} −${del}`;
}

/** What the commit sheet says a commit takes, from the last listing: "Commits N files", with
 * ", including M new" when M of them are new to the repository, untracked (`?`, which `add -A`
 * takes too) or already added (`A`), and "about N" when the Mac had more than it listed. Null
 * with nothing listed. */
export function commitScope(files: readonly FileChange[], more: number): string | null {
  const n = files.length + more;
  if (n === 0) return null;
  const fresh = files.filter((f) => f.status === "?" || f.status === "A").length;
  const count = `${more > 0 ? "about " : ""}${n === 1 ? "1 file" : `${n} files`}`;
  return fresh > 0 ? `Commits ${count}, including ${fresh} new` : `Commits ${count}`;
}

/** A row's key in the Changes list: a file's raw path and what the row is of it, JSON-encoded, so
 * that no path, whatever it holds, makes one key of two rows. */
export function rowKey(raw: string, ...part: (string | number)[]): string {
  return JSON.stringify([raw, ...part]);
}

/** What a status letter means, for a screen reader. */
export const STATUS_WORDS: Record<FileStatus, string> = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  "?": "untracked",
  U: "unmerged",
};

/** A path's last part and the directory before it ("" at the top). */
export function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf("/", path.length - 2);
  return cut < 0 ? { name: path, dir: "" } : { name: path.slice(cut + 1), dir: path.slice(0, cut) };
}

/** Said in Checks when no call looks like a test run. */
export const NO_TESTS = "No tests run in this session";

/**
 * A HEURISTIC, not a test report: a shell command that starts with a known test runner is taken
 * for a test run. A runner behind `cd x &&`, a script, or another tool is not seen, and a run's
 * pass is only its exit status.
 */
export const TEST_COMMAND = /^(cargo (nextest run|test)|npm (run )?test|pnpm (run )?test|yarn (run )?test|pytest|go test|npx (jest|vitest)|jest|vitest)\b/;

/** The Checks card: the last test run's command and whether it passed. */
export interface Checks {
  passed: boolean;
  command: string;
}

/** The newest finished shell call in the session's view whose command matches `TEST_COMMAND`
 * (the heuristic above), or null. One still running is passed over for the run before it. */
export function lastChecks(entries: readonly Entry[]): Checks | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry?.kind !== "tools") continue;
    for (let j = entry.calls.length - 1; j >= 0; j--) {
      const call = entry.calls[j];
      if (!call || call.phase === "running" || label(call.name) !== "Bash") continue;
      const command = call.target.trim();
      if (TEST_COMMAND.test(command)) return { passed: call.phase === "done", command };
    }
  }
  return null;
}

/** The Branch card's two lines: the branch ("detached" with none), and how far ahead of its
 * upstream it is, else whether anything is uncommitted. */
export function branchLines(c: { branch?: string | null; upstream?: string | null; ahead: number }, files: number): { name: string; detail: string } {
  const name = c.branch ?? "detached";
  if (c.ahead > 0 && c.upstream) return { name, detail: `${c.ahead} ahead of ${c.upstream}` };
  return { name, detail: files > 0 ? "uncommitted changes" : "clean" };
}

/** The end of a clipped diff. */
export const CLIPPED_NOTE = "The rest of this diff is on the Mac.";
/** A binary file's diff. */
export const BINARY_NOTE = "binary file";
/** Under a file opened while the listing failed: no diff can be asked for until one is in. */
export const ASK_AGAIN = "Ask for the changes again";
/** Under a file whose diff has been asked for and has not come. */
export const LOADING_DIFF = "Loading the diff…";
/** The hub's refusal of a workspace that is not in a repository, `unavailable` with these words
 * (`not_a_repository`, crates/octet-hub/src/git.rs): the screen's empty state, not a failure. */
export const NOT_A_REPOSITORY = "This folder isn't a git repository";
export const NOT_A_REPOSITORY_CODE = "unavailable";
/** Diffs out at once, at most: the hub runs two git calls at a time and refuses a third as busy. */
export const DIFFS_AT_ONCE = 2;
/** A diff the Mac was too busy for is asked for again at most this many times, after this pause. */
export const BUSY_RETRIES = 3;
export const BUSY_RETRY_MS = 500;
/** The most lines of a diff drawn: what the hub sends at most. */
export const MAX_DIFF_LINES = 2_000;

/** One drawn line of a diff: `add` and `del` lines have their sign apart from their code. */
export interface DiffLine {
  kind: "add" | "del" | "hunk" | "plain";
  sign: string;
  code: string;
}

/** A diff's lines from its first hunk on (git's header lines say nothing the row does not), or
 * every line, plain, when it has no hunk (a mode change). At most `MAX_DIFF_LINES`; `truncated`
 * when lines were left out to keep to that (a cleaned CR can make more lines than the hub sent). */
export function diffLines(text: string): { lines: DiffLine[]; truncated: boolean } {
  if (text === "") return { lines: [], truncated: false };
  const all = text.split("\n");
  if (all[all.length - 1] === "") all.pop();
  const first = all.findIndex((line) => line.startsWith("@@"));
  const lines = first < 0 ? all : all.slice(first);
  const out: DiffLine[] = [];
  for (const line of lines) {
    if (out.length === MAX_DIFF_LINES) return { lines: out, truncated: true };
    if (first < 0) out.push({ kind: "plain", sign: "", code: line });
    else if (line.startsWith("@@")) out.push({ kind: "hunk", sign: "", code: line });
    else if (line.startsWith("+")) out.push({ kind: "add", sign: "+", code: line.slice(1) });
    else if (line.startsWith("-")) out.push({ kind: "del", sign: "−", code: line.slice(1) });
    else if (line.startsWith(" ")) out.push({ kind: "plain", sign: " ", code: line.slice(1) });
    else out.push({ kind: "plain", sign: "", code: line });
  }
  return { lines: out, truncated: false };
}

/** One row of the Changes list: a file, a line of an open file's diff, or a note under an open
 * file. Keys are `rowKey`s of the raw path: two raw paths can clean to the same text. */
export type ChangeRow =
  | { kind: "file"; key: string; file: ListedFile; open: boolean }
  | { kind: "line"; key: string; line: DiffLine }
  | { kind: "note"; key: string; text: string; words: boolean };

/** The list rows of a diff's lines, in order, keyed by the file's raw path and the line's place.
 * Made once, when the diff arrives, not at each draw of the list. */
export function diffRows(raw: string, lines: readonly DiffLine[]): ChangeRow[] {
  return lines.map((line, n) => ({ kind: "line", key: rowKey(raw, n), line }));
}

/** Tools whose target is a file they wrote. */
const EDITS: readonly string[] = ["Edit", "MultiEdit", "NotebookEdit", "Write"];

/** The file a tools entry edited, for its "view ›": the first done edit's target, or null. */
export function editedFile(entry: Entry): string | null {
  if (entry.kind !== "tools") return null;
  for (const call of entry.calls) {
    if (call.phase === "done" && call.target !== "" && EDITS.includes(label(call.name))) return call.target;
  }
  return null;
}

/**
 * The one listed path that `file` (a tool's target: absolute, or relative to the workspace)
 * names, or null when none or several do. The listing's paths are from the repository's top:
 * - the path itself, listed once;
 * - else the longest path that ends an absolute (or longer) target: the most of it that matches;
 * - else the one path that ends in the target, which is relative to a workspace below the top.
 *   Two such paths ("a/x.ts" and "b/x.ts" for "x.ts") are no one file, so neither is named.
 */
export function matchFile(paths: readonly string[], file: string): string | null {
  if (file === "") return null;
  const exact = paths.filter((p) => p === file).length;
  if (exact > 0) return exact === 1 ? file : null;
  let within: string | null = null;
  let below: string | null = null;
  let belowCount = 0;
  for (const path of paths) {
    if (path === "") continue;
    if (file.endsWith(`/${path}`)) {
      if (within === null || path.length > within.length) within = path;
    } else if (path.endsWith(`/${file}`)) {
      below = path;
      belowCount += 1;
    }
  }
  if (within !== null) return paths.filter((p) => p === within).length === 1 ? within : null;
  return belowCount === 1 ? below : null;
}

/** The most characters of the session's first prompt the commit message is prefilled with. */
export const PREFILL_CHARS = 72;
/** The longest commit message, in characters: the hub's `COMMIT_MESSAGE_LIMIT`
 * (crates/octet-core/src/remote/protocol.rs), which it counts in code points. A text field counts
 * UTF-16 units, so a message it lets through is never over. */
export const COMMIT_CHARS = 2_000;
/** What the Face ID prompt says before a commit, which it always asks for. */
export const COMMIT_REASON = "Commit the changes";
/** What "Open PR on the desk" tells the user to run at the Mac: the phone never pushes or opens
 * a pull request itself. */
export const PR_COMMAND = "gh pr create";
export const PR_INTRO = "Run this on the Mac:";

/** The commit message's prefill: the earliest user entry in the session's view as one line, its
 * whitespace collapsed and trimmed, clipped at `PREFILL_CHARS` characters (a surrogate pair kept
 * whole) at the last whole word, with any space the clip leaves at the end dropped. A first word
 * longer than that is clipped where the limit falls. Empty with no prompt in view. */
export function firstPrompt(entries: readonly Entry[]): string {
  const first = entries.find((e) => e.kind === "user");
  if (first?.kind !== "user") return "";
  const chars = Array.from(first.text.replace(/\s+/g, " ").trim());
  let clip = chars.slice(0, PREFILL_CHARS);
  // The clip ends in a word: it goes back to the space before that word, if there is one.
  if (chars.length > PREFILL_CHARS && chars[PREFILL_CHARS] !== " ") {
    const space = clip.lastIndexOf(" ");
    if (space > 0) clip = clip.slice(0, space);
  }
  return clip.join("").trimEnd();
}

/** The toast for a commit's ack, "Committed <hash>": "Committed <hash> on <branch>", or without
 * " on <branch>" on a detached HEAD (`branch` null). The hash is taken only when it is one: hex. */
export function committedText(ack: unknown, branch: string | null): string {
  const message = typeof ack === "object" && ack !== null ? (ack as { message?: unknown }).message : undefined;
  const hash = /^Committed ([0-9a-f]{4,64})$/.exec(field(message, SHORT_CHARS).trim())?.[1];
  const head = hash === undefined ? "Committed" : `Committed ${hash}`;
  return branch ? `${head} on ${branch}` : head;
}
