// Compile-only: `npm run typecheck` fails if the generated protocol stops
// narrowing journal events by their `type`, a request's answer stops having the type its
// command implies, or the answers the client expects at run time (`ANSWERS`) and at compile
// time (`AnswerOf`) part. Nothing imports this file.
import type { HubClient } from "./client/HubClient";
import type { OwnAnswers } from "./client/requests";
import type { AnswerOf, RequestBody } from "./client/types";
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

// Every command is answered by the same kind of frame in `ANSWERS` (requests.ts, "ack" when it is
// not there) and in `AnswerOf` (types.ts): a command added to one and not the other fails here.
type Expected<T> = T extends keyof OwnAnswers ? OwnAnswers[T] : "ack";
type Typed<T> = AnswerOf<Extract<RequestBody, { type: T }>>["type"];
type Agrees = { [T in RequestBody["type"]]: [Expected<T>] extends [Typed<T>] ? ([Typed<T>] extends [Expected<T>] ? true : false) : false };
type AllTrue<R extends { [T in RequestBody["type"]]: true }> = R;
export type AnswersAgree = AllTrue<Agrees>;
