// Performance counts: the hub's busiest hour, applied through the real reducer and store. What
// must stay bounded (entries, bytes, calls) is held here; how long the work takes
// is held by `perf.timing.ts`, run alone by `npm run perf`.
import { MAX_BYTES, MAX_CALLS, MAX_ENTRIES } from "./model/transcript";
import { createOctetStore } from "./store";
import { BATCH, OTHER, SESSION, TEXT_EVENTS, TOOL_EVENTS, applyInBatches, callTurn, event, pairTurn, stream } from "./testing/frames";
import { applyM, k } from "./testing/keys";

const HOSTILE_CALLS = 20_000;
const READ_CALLS = 5_000;
const PAIRS = 60_000;

const toolsOf = (store: ReturnType<typeof createOctetStore>) =>
  (store.getState().bySession.get(k(SESSION))?.transcript.entries ?? []).flatMap((e) => (e.kind === "tools" ? [e] : []));

describe("performance counts", () => {
  it(`applies ${TEXT_EVENTS} text and ${TOOL_EVENTS} tool events into a transcript that has them`, () => {
    const store = createOctetStore();
    // Another session, with a view of its own, that the stream never touches.
    applyM(store, [event(OTHER, { type: "text", data: "quiet" })]);
    const other = store.getState().bySession.get(k(OTHER));
    expect(other).toBeDefined();

    applyInBatches(store, stream(), BATCH);

    const view = store.getState().bySession.get(k(SESSION));
    expect(view?.transcript.entries.length).toBeGreaterThan(40); // the prompts and turns are there
    const calls = view?.transcript.entries.flatMap((e) => (e.kind === "tools" ? e.calls : [])) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    const replies = view?.transcript.entries.filter((e) => e.kind === "reply") ?? [];
    expect(replies.at(-1)).toMatchObject({ done: true });
    expect(replies.at(-1)).toHaveProperty("text", expect.stringContaining("word19999 "));
    // Session B's view is the very object it was: nothing about A touched it.
    expect(store.getState().bySession.get(k(OTHER))).toBe(other);
  });

  it(`holds a hostile turn of ${HOSTILE_CALLS} empty calls in bounded memory`, () => {
    const store = createOctetStore();
    applyInBatches(store, callTurn(HOSTILE_CALLS, () => ({ name: "", target: "", detail: "" })), 200);
    const transcript = store.getState().bySession.get(k(SESSION))?.transcript;
    const entries = toolsOf(store);
    // Every call is charged for: the entry is not free, and none holds more than MAX_CALLS.
    expect(transcript?.bytes).toBeGreaterThan(0);
    expect(transcript?.bytes).toBeLessThanOrEqual(MAX_BYTES);
    expect(transcript?.entries.length).toBeLessThanOrEqual(MAX_ENTRIES);
    for (const e of entries) expect(e.calls.length).toBeLessThanOrEqual(MAX_CALLS);
    // What the phone does not hold is counted, for the "on the Mac" row.
    expect(entries.reduce((n, e) => n + e.calls.length + (e.more ?? 0), 0)).toBe(HOSTILE_CALLS);
  });

  it(`keeps no entry of a turn of ${READ_CALLS} Read calls over MAX_CALLS`, () => {
    const store = createOctetStore();
    applyInBatches(store, callTurn(READ_CALLS, (i) => ({ name: "Read", target: `src/f${i}.rs`, detail: "" })), BATCH);
    for (const e of toolsOf(store)) expect(e.calls.length).toBeLessThanOrEqual(MAX_CALLS);
  });

  it(`keeps the entries and the calls of a turn of ${PAIRS} text and call pairs inside MAX_ENTRIES`, () => {
    const store = createOctetStore();
    applyInBatches(store, pairTurn(PAIRS), 200);
    const transcript = store.getState().bySession.get(k(SESSION))?.transcript;
    expect(transcript?.entries.length).toBeLessThanOrEqual(MAX_ENTRIES);
    // A call to each pair, so the calls held are the ids the transcript can still pair an end with.
    expect(toolsOf(store).reduce((n, e) => n + e.calls.length, 0)).toBeLessThanOrEqual(MAX_ENTRIES);
  });

  it("keeps a session's transcript inside its limits however much streams", () => {
    const store = createOctetStore();
    applyInBatches(store, stream(), BATCH);
    const { transcript } = store.getState().bySession.get(k(SESSION)) ?? { transcript: null };
    expect(transcript?.entries.length).toBeLessThanOrEqual(1_000);
    expect(transcript?.bytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  });
});
