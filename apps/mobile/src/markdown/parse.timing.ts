// The markdown parser's budgets, in wall-clock time: pathological input parses in linear time.
// What the parser makes of any input is held by `parse.test.ts`. Run alone, by `npm run perf`.
import { PATHOLOGICAL_MARKDOWN } from "../testing/markdownInputs";
import { timed } from "../testing/timed";
import { parse } from "./parse";

describe("markdown_is_inert", () => {
  describe("pathological input parses in linear time", () => {
    it.each(PATHOLOGICAL_MARKDOWN)("%s", (_name, make) => {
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
