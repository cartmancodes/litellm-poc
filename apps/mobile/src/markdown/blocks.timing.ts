// The streaming parse's budget, in wall-clock time: a chunk costs the same however long the reply.
// What the blocks are is held by `blocks.test.ts`. Run alone, by `npm run perf`.
import { clearParsed, streamBlocks } from "./blocks";

afterEach(() => clearParsed());

describe("a streaming reply's blocks", () => {
  it("parse only what came since the last whole block: 100 chunks of a 16,000-paragraph reply in under 600 ms", () => {
    let text = Array.from({ length: 16_000 }, (_, i) => `p${i}`).join("\n\n");
    streamBlocks(text);
    const started = performance.now();
    for (let i = 0; i < 100; i++) {
      text += ` more${i}`;
      streamBlocks(text);
    }
    const took = performance.now() - started;
    console.log(`blocks: 100 chunks into 16,000 paragraphs took ${took.toFixed(0)} ms`);
    // A whole parse of the head each chunk takes far longer.
    expect(took).toBeLessThan(600);
  });

  it("parse a paragraph of no blank line only from its kept start: 100 chunks into an 80 KB paragraph as fast as 100 into a 2 KB one, give or take", () => {
    const chunk = (k: number) => `chunk ${k} ${"streamed text ".repeat(6)}`;
    const run = (chunks: number) => {
      clearParsed();
      let text = Array.from({ length: chunks }, (_, k) => chunk(k)).join("");
      streamBlocks(text);
      const started = performance.now();
      for (let k = 0; k < 100; k++) streamBlocks((text += chunk(k)));
      return performance.now() - started;
    };
    run(20); // warm
    const short = run(20);
    const long = run(850);
    console.log(`blocks: 100 chunks into a 2 KB paragraph took ${short.toFixed(1)} ms, into an 80 KB one ${long.toFixed(1)} ms`);
    // A whole parse of the paragraph each chunk takes about ten times as long.
    expect(long).toBeLessThan(short * 4 + 20);
  });
});
