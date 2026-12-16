// Performance budgets, in wall-clock time: the hub's busiest hour, applied through the real
// reducer and store. The budgets are generous for a phone's CPU but tight for the work, so a
// change that makes a batch cost more per event (or more per session) fails here rather than on a
// train. What the work keeps (entries, bytes, calls) is held by `perf.test.ts`. Run alone, by
// `npm run perf`.
import type { BatchItem } from "./client/HubClient";
import { callIndexSize } from "./model/transcript";
import { createOctetStore } from "./store";
import { BATCH, OTHER, SESSION, TEXT_EVENTS, TOOL_EVENTS, callTurn, event, pairTurn, stream } from "./testing/frames";
import { applyM, k } from "./testing/keys";

// Times on a Mac: alone, beside the other suites, and beside them on a busy machine. Budgets
// leave room for the last (a CI runner is no faster) and still fail what the code did before.
/** 12-14 ms alone, 60-115 ms beside the other suites, 319 ms on a busy machine. */
const BUDGET_MS = 1_000;
// The tool-call budgets are totals. The worst batch is logged, not held: there one garbage
// collection is most of the number. Before calls had a fixed cost, a cap per entry and a lookup
// by id, a turn's batches grew dearer with every call, and both totals failed.
/** A hostile hub's turn: calls with no name, target or detail, which once cost nothing. Now
 * 14-24 ms alone, 73-113 ms beside the other suites, 152 ms busy (it was 1,885-2,009 ms alone). */
const HOSTILE_CALLS = 20_000;
const HOSTILE_BUDGET_MS = 600;
/** A real long turn: an agent reading file after file with no text between. Now 4-11 ms alone,
 * 12-33 ms beside the other suites (it was 178-180 ms alone). */
const READ_CALLS = 5_000;
const READ_BUDGET_MS = 100;
/** Text, then a call, again and again in one turn: each pair makes two entries, so old ones are
 * trimmed all along. Before round 1 it took 136 ms; with a call map copied per batch, 6.3 s. The budget
 * is far under that, but loose enough for a loaded machine: it once took 548 ms beside a build. */
const PAIRS = 60_000;
const PAIRS_BUDGET_MS = 1000;
/** One batch's worst case: 3-10 ms alone, 26 ms beside a Rust build; the copied map's was 148. */
const PAIRS_BATCH_MS = 50;

/** Applies `frames` in batches of `size`; the total and the worst batch, in ms. */
const timedBatches = (store: ReturnType<typeof createOctetStore>, frames: BatchItem[], size: number) => {
  let worst = 0;
  const started = performance.now();
  for (let i = 0; i < frames.length; i += size) {
    const t = performance.now();
    applyM(store, frames.slice(i, i + size));
    worst = Math.max(worst, performance.now() - t);
  }
  return { took: performance.now() - started, worst };
};

describe("performance budgets", () => {
  it(`applies ${TEXT_EVENTS} text and ${TOOL_EVENTS} tool events in under ${BUDGET_MS} ms`, () => {
    const store = createOctetStore();
    // Another session, with a view of its own, that the stream never touches.
    applyM(store, [event(OTHER, { type: "text", data: "quiet" })]);

    const frames = stream();
    const batches: BatchItem[][] = [];
    for (let i = 0; i < frames.length; i += BATCH) batches.push(frames.slice(i, i + BATCH));

    const started = performance.now();
    for (const batch of batches) applyM(store, batch);
    const took = performance.now() - started;
    console.log(`perf: ${frames.length} frames in ${batches.length} batches took ${took.toFixed(0)} ms`);

    expect(took).toBeLessThan(BUDGET_MS);
  });

  it(`takes a hostile turn of ${HOSTILE_CALLS} empty calls in under ${HOSTILE_BUDGET_MS} ms`, () => {
    const store = createOctetStore();
    const { took, worst } = timedBatches(store, callTurn(HOSTILE_CALLS, () => ({ name: "", target: "", detail: "" })), 200);
    console.log(`perf: ${HOSTILE_CALLS} empty calls took ${took.toFixed(0)} ms, worst batch ${worst.toFixed(1)} ms`);
    expect(took).toBeLessThan(HOSTILE_BUDGET_MS);
  });

  it(`takes a turn of ${READ_CALLS} Read calls in under ${READ_BUDGET_MS} ms`, () => {
    const store = createOctetStore();
    const { took, worst } = timedBatches(store, callTurn(READ_CALLS, (i) => ({ name: "Read", target: `src/f${i}.rs`, detail: "" })), BATCH);
    console.log(`perf: ${READ_CALLS} Read calls took ${took.toFixed(0)} ms, worst batch ${worst.toFixed(1)} ms`);
    expect(took).toBeLessThan(READ_BUDGET_MS);
  });

  it(`takes a turn of ${PAIRS} text and call pairs in under ${PAIRS_BUDGET_MS} ms, no batch over ${PAIRS_BATCH_MS} ms`, () => {
    const store = createOctetStore();
    const { took, worst } = timedBatches(store, pairTurn(PAIRS), 200);
    const transcript = store.getState().bySession.get(k(SESSION))?.transcript;
    const size = transcript ? callIndexSize(transcript) : -1;
    console.log(`perf: ${PAIRS} text and call pairs took ${took.toFixed(0)} ms, worst batch ${worst.toFixed(1)} ms, ${size} ids kept`);
    expect(took).toBeLessThan(PAIRS_BUDGET_MS);
    expect(worst).toBeLessThan(PAIRS_BATCH_MS);
  });
});
