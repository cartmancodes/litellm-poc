import { octetStore } from "../store";
import { MAX_BLOCKS, PARSE_CACHE_BYTES, cachedBytes, clearParsed, doneBlocks, streamBlocks, wholeBlocks } from "./blocks";
import { parse } from "./parse";
import { utf8Length } from "../util/utf8";

afterEach(() => clearParsed());

/** Replies that cross every kind of block, fences with blank lines inside them included. */
const CORPUS = [
  "Hello **world**\n\nSecond paragraph\nstill second\n\n# Title\n\n- a\n- b\n\n  continued\n\n1. one\n2. two\n",
  "```ts\nconst a = 1;\n\n\nconst b = 2;\n```\n\nafter the fence\n\n~~~\nopen fence\n\nnever closed",
  "> quote\nlazy line\n\n> again\n\n```a```\n\ntext\r\n\r\nwindows lines\r\n",
  "````\n```\nnot a close\n\n````\n\n- item\n\n```\n\n\n",
  "",
  "\n\n\n",
  // Past MAX_BLOCKS blocks, then an open fence and a list at the end.
  Array.from({ length: MAX_BLOCKS + 50 }, (_, i) => `p${i}`).join("\n\n") + "\n\n```ts\nopen\n\nstill open",
  Array.from({ length: MAX_BLOCKS + 50 }, (_, i) => (i % 3 === 0 ? `\`\`\`\nf${i}\n\n\`\`\`` : `- l${i}\n- m${i}`)).join("\n\n") + "\n\n- last\n\n  more",
];

/** Where a reply's stream may have stopped: every place in a short text, and in a long one the
 * ends, the middle, just after a blank line, inside a fence, and every 997th place. */
function cutsOf(text: string): number[] {
  if (text.length <= 200) return Array.from({ length: text.length + 1 }, (_, i) => i);
  const cuts = [0, 1, Math.floor(text.length / 2), text.length - 1, text.length];
  cuts.push(text.indexOf("\n\n") + 2, text.lastIndexOf("\n\n") + 2, text.indexOf("```") + 5, text.lastIndexOf("```") + 5);
  for (let i = 997; i < text.length; i += 997) cuts.push(i);
  return cuts.filter((c) => c >= 0 && c <= text.length);
}

describe("a streaming reply's blocks", () => {
  it("are the blocks of the whole text, however the text grew", () => {
    for (const text of CORPUS) {
      for (const step of [1, 2, 3, 7, 16]) {
        clearParsed();
        let shown: ReturnType<typeof streamBlocks> | null = null;
        for (let end = 0; end <= text.length; end += step) shown = streamBlocks(text.slice(0, end));
        shown = streamBlocks(text);
        expect([text, step, shown.blocks]).toEqual([text, step, parse(text).slice(-MAX_BLOCKS)]);
        expect(shown.total).toBe(parse(text).length);
      }
    }
  });

  it("count a long reply's blocks and keep the newest MAX_BLOCKS of them as chunks stream into it", () => {
    let text = Array.from({ length: 16_000 }, (_, i) => `p${i}`).join("\n\n");
    let last = streamBlocks(text);
    for (let i = 0; i < 100; i++) {
      text += ` more${i}`;
      last = streamBlocks(text);
    }
    expect(last.total).toBe(16_000);
    expect(last.blocks.length).toBeLessThanOrEqual(MAX_BLOCKS);
    expect(last.more).toBe(16_000 - MAX_BLOCKS);
  });

  it("draw the newest MAX_BLOCKS of a long reply, each kept the same object as it streams", () => {
    let text = Array.from({ length: 1_000 }, (_, i) => `p${i}`).join("\n\n");
    const before = streamBlocks(text);
    expect(before.blocks).toEqual(parse(text).slice(-MAX_BLOCKS));
    expect(before.more).toBe(1_000 - MAX_BLOCKS);
    text += "\n\nanother";
    const after = streamBlocks(text);
    expect(after.blocks).toEqual(parse(text).slice(-MAX_BLOCKS));
    expect(after.more).toBe(before.more + 1);
    // The window moved on by one: the blocks still in it are the very objects drawn before, so
    // only the new one and the grown one draw again.
    expect(after.blocks.slice(0, MAX_BLOCKS - 2)).toEqual(before.blocks.slice(1, MAX_BLOCKS - 1));
    after.blocks.slice(0, MAX_BLOCKS - 2).forEach((b, i) => expect(b).toBe(before.blocks[i + 1]));
  });

  it("start over when the reply's start was dropped", () => {
    streamBlocks("old start\n\nold middle\n\n");
    expect(streamBlocks("[earlier output is on the Mac]\nnew\n\nend").blocks).toEqual(parse("[earlier output is on the Mac]\nnew\n\nend"));
  });
});

describe("a finished reply's blocks", () => {
  it("draw at most MAX_BLOCKS, and count the rest", () => {
    expect(MAX_BLOCKS).toBe(400);
    const text = "```\n".repeat(16_000);
    const shown = doneBlocks(text);
    expect(shown.total).toBe(parse(text).length);
    expect(shown.blocks).toHaveLength(MAX_BLOCKS);
    expect(shown.blocks).toEqual(parse(text).slice(-MAX_BLOCKS)); // the newest
    expect(shown.more).toBe(shown.total - MAX_BLOCKS);
    const small = doneBlocks("a\n\nb");
    expect(small).toMatchObject({ total: 2, more: 0 });
  });

  it("are those of a cold parse, however the reply streamed", () => {
    for (const text of CORPUS) {
      for (const cut of cutsOf(text)) {
        clearParsed();
        streamBlocks(text.slice(0, cut));
        const done = doneBlocks(text);
        expect([text.length, cut, done.blocks]).toEqual([text.length, cut, parse(text).slice(-MAX_BLOCKS)]);
        expect(done.total).toBe(parse(text).length);
        expect(done.more).toBe(Math.max(0, done.total - MAX_BLOCKS));
        expect(done.parts[0].concat(done.parts[1])).toEqual(done.blocks);
      }
    }
  });

  it("are those of a cold parse when the final text is longer than the last chunk streamed", () => {
    for (const text of CORPUS) {
      for (const step of [1, 5, 40, 997]) {
        for (const behind of [1, 2, 9, 300]) {
          clearParsed();
          const last = Math.max(0, text.length - behind);
          for (let end = 0; end <= last; end += step) streamBlocks(text.slice(0, end));
          const done = doneBlocks(text);
          expect([text.length, step, behind, done.blocks]).toEqual([text.length, step, behind, parse(text).slice(-MAX_BLOCKS)]);
        }
      }
    }
  });

  it("keep the head the reply's stream drew", () => {
    clearParsed();
    const text = "one\n\ntwo\n\nthree";
    const streamed = streamBlocks(text);
    const done = doneBlocks(text);
    expect(done.parts[0]).toBe(streamed.parts[0]);
    expect(done.blocks[0]).toBe(streamed.blocks[0]);
  });

  it("keep the head of a stream that stopped short of the final text", () => {
    clearParsed();
    const streamed = streamBlocks("one\n\ntwo\n\nthr");
    const done = doneBlocks("one\n\ntwo\n\nthree and the rest\n\nfour");
    expect(done.parts[0]).toBe(streamed.parts[0]);
    expect(done.blocks).toEqual(parse("one\n\ntwo\n\nthree and the rest\n\nfour"));
  });

  it("have no second part when no stream was kept", () => {
    clearParsed();
    const a = doneBlocks("a\n\nb");
    const b = doneBlocks("c\n\nd");
    expect(a.parts[0]).toBe(a.blocks);
    expect(a.parts[1]).toEqual([]);
    expect(b.parts[1]).toBe(a.parts[1]); // one shared empty array
  });

  it("never take the stream of another reply", () => {
    clearParsed();
    const other = streamBlocks("alpha\n\nbeta\n\ngamma");
    const done = doneBlocks("one\n\ntwo\n\nthree");
    expect(done.blocks).toEqual(parse("one\n\ntwo\n\nthree"));
    // The other reply's stream is still there to carry on from.
    const next = streamBlocks("alpha\n\nbeta\n\ngamma and more");
    expect(next.parts[0]).toBe(other.parts[0]);
  });

  it("drop the stream they took", () => {
    clearParsed();
    const streamed = streamBlocks("one\n\ntwo\n\nthree");
    doneBlocks("one\n\ntwo\n\nthree");
    expect(streamBlocks("one\n\ntwo\n\nthree!").parts[0]).not.toBe(streamed.parts[0]);
    clearParsed();
    const again = streamBlocks("one\n\ntwo\n\nthree");
    doneBlocks("one\n\ntwo\n\nthree and four");
    expect(doneBlocks("one\n\ntwo\n\nthree and four\n\nfive").parts[0]).not.toBe(again.parts[0]);
  });

  it("count the bytes of the text they were made for, however they were made", () => {
    clearParsed();
    const text = "one\n\ntwo\n\nthree é\n\nfour";
    streamBlocks(text.slice(0, 12));
    doneBlocks(text);
    expect(cachedBytes()).toBe(utf8Length(text));
    expect(doneBlocks(text)).toBe(doneBlocks(text)); // cached under the whole text
    expect(cachedBytes()).toBe(utf8Length(text));
    clearParsed();
    expect(cachedBytes()).toBe(0);
    // Past the cache's size a result is made, not kept.
    const big = Array.from({ length: 40_000 }, (_, i) => `paragraph ${i} ${"x".repeat(60)}`).join("\n\n");
    expect(utf8Length(big)).toBeGreaterThan(PARSE_CACHE_BYTES);
    streamBlocks(big.slice(0, big.length - 10));
    expect(doneBlocks(big).blocks).toEqual(parse(big).slice(-MAX_BLOCKS));
    expect(cachedBytes()).toBe(0);
  });

  it("are parsed once per text", () => {
    expect(doneBlocks("same\n\ntext")).toBe(doneBlocks("same\n\ntext"));
  });

  it(`are cached up to ${PARSE_CACHE_BYTES} bytes in all, and forgotten on a reset`, () => {
    expect(PARSE_CACHE_BYTES).toBe(2 * 1024 * 1024);
    for (let i = 0; i < 64; i++) doneBlocks(`${i}`.padEnd(64 * 1024, "x"));
    expect(cachedBytes()).toBeGreaterThan(0);
    expect(cachedBytes()).toBeLessThanOrEqual(PARSE_CACHE_BYTES);
    // Unpairing (or pairing with another Mac) resets the app's store, which forgets the cache.
    octetStore.getState().reset();
    expect(cachedBytes()).toBe(0);
  });
});

describe("the blocks a cut-off start holds whole", () => {
  it.each([
    ["", 0],
    ["one\n\ntwo\n\n", 2], // cut at a block's start
    ["one\n\ntw", 1], // cut through "two"
    ["one\n\ntwo\n", 1], // the next line may go on with "two"
    ["# Title\n\n- a\n- b\n\n", 2],
    ["one\n\n```\ncode\n\nmore", 1], // a fence still open goes on past the cut
    ["```\ncode\n```\n\n", 1],
  ])("%j holds %i", (text, n) => {
    expect(wholeBlocks(text)).toBe(n);
  });
});
