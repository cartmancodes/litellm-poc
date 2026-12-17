// What a request expects back: the answer each command's type implies, and how many characters of
// a refusal's words are kept. Each pending request keeps both; an answer of another kind refuses
// it (HubClient.ts).
import { SHORT_CHARS } from "../model/text";
import type { RequestBody } from "./types";

/** The kind of frame that answers a request (`AnswerOf` is its type). */
export type AnswerType = "ack" | "recent" | "changes" | "diff";

/** The commands answered by a frame of their own, as written: protocol.typecheck.ts holds it to
 * `AnswerOf`. */
const OWN_ANSWERS = {
  recent: "recent",
  changes: "changes",
  diff: "diff",
} as const satisfies { readonly [T in RequestBody["type"]]?: AnswerType };
export type OwnAnswers = typeof OWN_ANSWERS;

/** The commands answered by a frame of their own; every other is answered by `ack`. */
export const ANSWERS: { readonly [T in RequestBody["type"]]?: "recent" | "changes" | "diff" } = OWN_ANSWERS;

/** The kind of frame that answers `cmd`. */
export const answerType = (cmd: RequestBody): AnswerType => ANSWERS[cmd.type] ?? "ack";

/** The most UTF-16 units kept of a commit's refusal: git's own words, which the hub clips to the
 * last 2,000 characters (`GIT_WORDS`, crates/octet-hub/src/git.rs, counted in Unicode scalars),
 * where a hook puts its summary. A scalar is at most two units, so the hub's words come whole. */
const COMMIT_WORDS_CHARS = 4_000;

/** The commands whose refusal keeps more than `SHORT_CHARS` of the hub's words. */
const WORDS: { readonly [T in RequestBody["type"]]?: number } = {
  commit: COMMIT_WORDS_CHARS,
};

/** The most characters of a refusal of `cmd` kept. */
export const wordsOf = (cmd: RequestBody): number => WORDS[cmd.type] ?? SHORT_CHARS;
