// The records tests build over and over: a session row, an approval gist, a session waiting on one,
// and the frames of one session's journal. Not imported by the app.
import type { ApprovalInfo, SessionInfo } from "../protocol";

/** The private key, as hex, each saved pairing's keychain entry holds. */
export const TOKEN = "cd".repeat(32);

/** An idle Claude session `id` in a workspace of its own name. */
export const info = (id: string, extra: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  engine: "claude",
  workspace: `/Users/me/Projects/${id}`,
  mode: "ask",
  phase: "idle",
  approvals: 0,
  from_phone: false,
  ...extra,
});

/** The gist of approval `id`: a Bash command once, `make test-<id>`, in `/w`. */
export const gist = (id: number, summary: Partial<ApprovalInfo["summary"]> = {}): ApprovalInfo => ({
  id,
  summary: { action: "Bash", command: `make test-${id}`, files: [], scope: "this command once", cwd: "/w", ...summary },
});

/** A running session with one approval waiting, its gist on the row. */
export const waiting = (id: string, approval: ApprovalInfo, extra: Partial<SessionInfo> = {}): SessionInfo =>
  info(id, { approvals: 1, phase: "running", approval, ...extra });

/** The frames of journal `name` of `session`, as the Mac sends them: `ev` numbers its events from 1,
 * and `subscribed` is the reply to a subscription that starts at the beginning. */
export function journal(session: string, name = "j1") {
  let seq = 0;
  return {
    ev: (event: object) => ({ type: "event", session, journal: name, seq: ++seq, event }),
    subscribed: (from: "start" = "start") => ({ type: "subscribed", session, from, journals: [name] }),
  };
}
