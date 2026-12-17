import { PLACEHOLDER, PROMPT_LIMIT, nextMode, placeholderFor, sendLabelOf, tooLong } from "./prompt";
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

describe("placeholders follow the state", () => {
  it("are the spec's words", () => {
    expect(PLACEHOLDER).toEqual({
      approval: "Or say what to do instead",
      running: "Working… esc cancels",
      question: "Answer, or describe a change",
      idle: "Ask, describe a change, or /help",
    });
    expect(placeholderFor({ approval: true, running: true, question: true })).toBe(PLACEHOLDER.approval);
    expect(placeholderFor({ approval: false, running: true, question: true })).toBe(PLACEHOLDER.running);
    expect(placeholderFor({ approval: false, running: false, question: true })).toBe(PLACEHOLDER.question);
    expect(placeholderFor({ approval: false, running: false, question: false })).toBe(PLACEHOLDER.idle);
  });
});

describe("⇧tab", () => {
  it("cycles ask → accept-edits → auto → ask, and never to full access", () => {
    expect(nextMode("ask", null)).toBe("accept-edits");
    expect(nextMode("accept-edits", null)).toBe("auto");
    expect(nextMode("auto", null)).toBe("ask");
    expect(nextMode("full-access", null)).toBe("ask");
    const all = ["ask", "accept-edits", "auto", "full-access"] as const;
    expect(nextMode("auto", all)).toBe("ask");
    // Only the modes the session offers.
    expect(nextMode("ask", ["ask", "auto", "full-access"])).toBe("auto");
    expect(nextMode("auto", ["ask", "auto"])).toBe("ask");
    expect(nextMode("ask", ["ask", "full-access"])).toBeNull();
    expect(nextMode("full-access", ["full-access"])).toBeNull();
  });
});

describe("sendLabelOf", () => {
  it("labels the send key for what a return would do", () => {
    expect(sendLabelOf({ command: "/export", steers: true, running: true })).toBe("Run /export");
    expect(sendLabelOf({ command: null, steers: true, running: true })).toBe("Steer");
    expect(sendLabelOf({ command: null, steers: false, running: true })).toBe("Queue");
    expect(sendLabelOf({ command: null, steers: false, running: false })).toBe("Send");
  });
});
