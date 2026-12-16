// The markdown parser's budgets, in wall-clock time: pathological input parses in linear time.
// What the parser makes of any input is held by `parse.test.ts`. Run alone, by `npm run perf`.
import { timed } from "../testing/timed";
import { parse } from "./parse";

describe("markdown_is_inert", () => {
  describe("pathological input parses in linear time", () => {
    const cases: [string, () => string][] = [
      ["10k nested stars", () => "*a ".repeat(10_000) + " a*".repeat(10_000)],
      ["10k stars in a run", () => "*".repeat(10_000)],
      ["10k openers that never close", () => "*a".repeat(10_000)],
      ["10k bold openers and an italic closer each", () => "**a *b".repeat(10_000)],
      ["1 MB of backticks", () => "`".repeat(1_000_000)],
      ["1 MB of backtick runs of every length", () => {
        let s = "";
        for (let n = 1; s.length < 1_000_000; n++) s += "`".repeat(n) + "x";
        return s;
      }],
      ["10k brackets before one link", () => "[".repeat(10_000) + "a](u)"],
      ["10k links that never close", () => "[a](".repeat(10_000)],
      ["10k list items", () => "- item\n".repeat(10_000)],
      ["10k fences", () => "```\n".repeat(10_000)],
      ["10k quote markers", () => ">".repeat(10_000)],
      ["a heading of 100k spaces", () => "# a" + " ".repeat(100_000) + "x"],
      ["a heading of 50k closing hashes", () => "# a" + " #".repeat(50_000) + " x"],
      ["100k underscores between words", () => "a_".repeat(100_000)],
    ];
    it.each(cases)("%s", (_name, make) => {
      const input = make();
      expect(timed(() => parse(input))).toBeLessThan(400);
    });

    it("twice the input takes about twice the time, not four times", () => {
      const make = (n: number) => "*a [b](".repeat(n) + "`".repeat(n) + "_c".repeat(n);
      const small = timed(() => parse(make(20_000)));
      const large = timed(() => parse(make(80_000)));
      // 4x the input: a quadratic parser takes 16x; allow generous noise.
      expect(large).toBeLessThan(Math.max(small, 1) * 10);
    });
  });
});
