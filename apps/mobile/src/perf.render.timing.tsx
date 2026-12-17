// Render budgets, in wall-clock time: how long one very long reply takes to draw, whole and as it
// streams. What is drawn (the text nodes, the draws of other parts) is held by
// `perf.render.test.tsx`. Run alone, by `npm run perf`.
import { render } from "@testing-library/react-native";

import type { Entry } from "./model/transcript";

import { TranscriptRow } from "./components/TranscriptRow";

/** A reply of this many paragraphs is 3 bytes each: well inside the limits on text. */
const PARAGRAPHS = 16_000;
const CHUNKS = 10;
// Times on a Mac: alone, beside the other suites, and on a busy machine. Budgets leave room
// for the last and still fail what the code did before.
/** 10 chunks: 6-7 ms alone, 14-32 ms beside the other suites, 131 ms busy (it was 2,446 ms:
 * every chunk split and drew all 16,000 paragraphs). */
const STREAM_BUDGET_MS = 500;
/** One finished reply of 16,000 fences: 62-64 ms alone, 125-222 ms beside the other suites (it
 * was 501-650 ms alone). The time is a guard; what failed before is the count of text nodes:
 * one view per block, 16,000 of them. */
const DONE_BUDGET_MS = 1_000;

/** A reply of `n` short paragraphs, streaming or done. */
const reply = (n: number, done: boolean): Extract<Entry, { kind: "reply" }> => ({
  kind: "reply",
  key: "1",
  text: Array.from({ length: n }, (_, i) => `p${i}`).join("\n\n"),
  done,
});
const toggle = () => undefined;

describe("one long reply", () => {
  it(`streams ${CHUNKS} chunks into a reply of ${PARAGRAPHS} paragraphs in under ${STREAM_BUDGET_MS} ms`, async () => {
    let entry = reply(PARAGRAPHS, false);
    const view = await render(<TranscriptRow entry={entry} open={false} onToggle={toggle} />);
    const started = performance.now();
    for (let i = 0; i < CHUNKS; i++) {
      entry = { ...entry, text: `${entry.text} more${i}` };
      await view.rerender(<TranscriptRow entry={entry} open={false} onToggle={toggle} />);
    }
    const took = performance.now() - started;
    console.log(`render: ${CHUNKS} chunks into ${PARAGRAPHS} paragraphs took ${took.toFixed(0)} ms`);
    expect(took).toBeLessThan(STREAM_BUDGET_MS);
  }, 60_000); // a slow run fails on the budget, with its time, not on jest's timeout

  it(`draws a finished reply of ${PARAGRAPHS} code fences in under ${DONE_BUDGET_MS} ms`, async () => {
    const entry: Entry = { kind: "reply", key: "2", text: "```\n".repeat(PARAGRAPHS), done: true };
    const started = performance.now();
    await render(<TranscriptRow entry={entry} open={false} onToggle={toggle} />);
    const took = performance.now() - started;
    console.log(`render: a finished reply of ${PARAGRAPHS} fences took ${took.toFixed(0)} ms`);
    expect(took).toBeLessThan(DONE_BUDGET_MS);
  });
});
