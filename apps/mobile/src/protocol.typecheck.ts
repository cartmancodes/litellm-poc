// Compile-only: `npm run typecheck` fails if the generated protocol stops
// narrowing journal events by their `type`, or a request's answer stops having the type its
// command implies. Nothing imports this file.
import type { HubClient } from "./client/HubClient";
import { isKnownEvent, type AckFrame, type DiffFrame, type JournalEvent, type RegisterPushCommand } from "./protocol";

export function text(e: JournalEvent): string {
  if (isKnownEvent(e) && e.type === "text") {
    const s: string = e.data;
    return s;
  }
  return "";
}

export function approvalId(e: JournalEvent): number | null {
  if (isKnownEvent(e) && e.type === "approval_closed") {
    const id: number = e.data;
    return id;
  }
  return null;
}

// Turning notifications off is said with an explicit null; the hub refuses an omitted token.
export const pushOff: RegisterPushCommand = { v: 1, type: "register_push", req: 1, token: null };
// @ts-expect-error `token` is required
export const pushOmitted: RegisterPushCommand = { v: 1, type: "register_push", req: 1 };

// A request's answer has the type its command implies (client/requests.ts).
export const diffAnswer = (client: HubClient): Promise<DiffFrame> => client.request({ type: "diff", session: "s", path: "p" });
// @ts-expect-error a diff is never answered by an ack
export const diffAcked = (client: HubClient): Promise<AckFrame> => client.request({ type: "diff", session: "s", path: "p" });
