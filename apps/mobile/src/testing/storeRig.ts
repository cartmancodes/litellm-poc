// For the store's tests (src/store/*.test.ts): the hub's frames, as one Mac sends them, with each
// session's journal numbered from 1 again at `resetSeqs`. Not imported by the app.
import { type CatalogInfo, type JournalEvent, type SessionInfo, type StateInfo, type ToPhone } from "../protocol";

export const sessions = (...list: SessionInfo[]): ToPhone => ({ v: 1, type: "sessions", sessions: list });
let seqs = new Map<string, number>();
/** Numbers every session's journal from 1 again. */
export const resetSeqs = (): void => void (seqs = new Map());
export const journalEvent = (session: string, event: JournalEvent, seq?: number): ToPhone => {
  const n = seq ?? (seqs.get(session) ?? 0) + 1;
  seqs.set(session, n);
  return { v: 1, type: "event", session, journal: "j1", seq: n, event };
};
export const text = (session: string, data: string) => journalEvent(session, { type: "text", data });
export const user = (session: string, data: string) => journalEvent(session, { type: "user", data });
export const subscribedFrom = (session: string, from: "cursor" | "start"): ToPhone => ({ v: 1, type: "subscribed", session, from, journals: ["j1"] });
export const stateFrame = (session: string, state: Partial<StateInfo> = {}): ToPhone => ({
  v: 1,
  type: "state",
  session,
  state: { phase: "idle", queue: [], queued: 0, mode: "ask", approvals: [], ...state },
});
export const catalogFrame = (session: string): ToPhone => {
  const catalog: CatalogInfo = { modes: ["ask"], current_mode: "ask", models: [], current: null };
  return { v: 1, type: "catalog", session, catalog };
};
