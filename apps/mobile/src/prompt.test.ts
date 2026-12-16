import { PROMPT_LIMIT, tooLong } from "./prompt";
import { utf8Length } from "./util/utf8";

describe("tooLong", () => {
  it("refuses a prompt that fits in bytes but not in a frame", () => {
    const text = "\u0001".repeat(20_000); // 20,000 bytes, 120,000 once JSON-escaped
    expect(utf8Length(text)).toBeLessThan(PROMPT_LIMIT);
    expect(tooLong(text, "prompt", "s")).toBe(true);
    expect(tooLong("hello", "prompt", "s")).toBe(false);
  });

  it("refuses more than PROMPT_LIMIT bytes, and takes exactly that many", () => {
    expect(tooLong("a".repeat(PROMPT_LIMIT + 1), "prompt", "s")).toBe(true);
    expect(tooLong("a".repeat(PROMPT_LIMIT), "steer", "s")).toBe(false);
  });
});
