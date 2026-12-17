// The hub's frames as the performance tests feed them to the store: a long stream of text and
// tool calls, and turns of calls. Shared by `perf.test.ts` (what is kept) and `perf.timing.ts`
// (how long it takes), which each apply them to a store of their own.
import type { BatchItem } from "../client/HubClient";
import type { OctetStore } from "../store";
import { applyM } from "./keys";

export const SESSION = "a";
export const OTHER = "b";
export const TEXT_EVENTS = 20_000;
export const TOOL_EVENTS = 2_000;
/** The client delivers at most one batch per 50 ms; a busy one holds a few dozen frames. */
export const BATCH = 50;

let seq = 0;
export const event = (session: string, ev: object): BatchItem =>
  ({ v: 1, type: "event", session, journal: "j1", seq: ++seq, event: ev }) as BatchItem;

const subscribed = (): BatchItem => ({ v: 1, type: "subscribed", session: SESSION, from: "start", journals: ["j1"] }) as BatchItem;

/** Text chunks, with a prompt and a finished turn every 500, and 1,000 tool calls (started, then
 * done) spread through them. */
export function stream(): BatchItem[] {
  const frames: BatchItem[] = [subscribed()];
  let tools = 0;
  for (let i = 0; i < TEXT_EVENTS; i++) {
    if (i % 500 === 0) frames.push(event(SESSION, { type: "user", data: `prompt ${i}` }));
    frames.push(event(SESSION, { type: "text", data: `word${i} ` }));
    if (i % 20 === 10 && tools < TOOL_EVENTS / 2) {
      const call = { id: `t${tools++}`, name: "Bash", target: `cargo test ${i}`, phase: "running", detail: "" };
      frames.push(event(SESSION, { type: "tool", data: call }));
      frames.push(event(SESSION, { type: "tool", data: { ...call, phase: "done", detail: "ok" } }));
    }
    if (i % 500 === 499) frames.push(event(SESSION, { type: "finished", data: "" }));
  }
  return frames;
}

/** One turn of `n` calls, each started then done, with no text between them. */
export function callTurn(n: number, made: (i: number) => { name: string; target: string; detail: string }): BatchItem[] {
  const frames: BatchItem[] = [subscribed(), event(SESSION, { type: "user", data: "go" })];
  for (let i = 0; i < n; i++) {
    const { name, target, detail } = made(i);
    frames.push(event(SESSION, { type: "tool", data: { id: `c${i}`, name, target, phase: "running", detail: "" } }));
    frames.push(event(SESSION, { type: "tool", data: { id: `c${i}`, name, target, phase: "done", detail } }));
  }
  return frames;
}

/** One turn of `n` text and call pairs: each call starts and never ends. */
export function pairTurn(n: number): BatchItem[] {
  const frames: BatchItem[] = [subscribed(), event(SESSION, { type: "user", data: "go" })];
  for (let i = 0; i < n; i++) {
    frames.push(event(SESSION, { type: "text", data: "x" }));
    frames.push(event(SESSION, { type: "tool", data: { id: `call-${i}`, name: "R", target: "", phase: "running", detail: "" } }));
  }
  return frames;
}

/** Applies `frames` to `store` in batches of `size`. */
export function applyInBatches(store: OctetStore, frames: BatchItem[], size: number): void {
  for (let i = 0; i < frames.length; i += size) applyM(store, frames.slice(i, i + size));
}
