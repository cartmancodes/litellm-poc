import { PATHOLOGICAL_MARKDOWN } from "../testing/markdownInputs";
import { inline, parse, type Block, type Span } from "./parse";

const p = (...spans: Span[]): Block => ({ type: "paragraph", spans });
const t = (text: string, extra: Omit<Span, "text"> = {}): Span => ({ text, ...extra });

describe("markdown_is_inert", () => {
  describe("blocks", () => {
    it("splits paragraphs on blank lines and keeps line breaks inside one", () => {
      expect(parse("one\ntwo\n\nthree")).toEqual([p(t("one\ntwo")), p(t("three"))]);
    });

    it("reads headings of one to six hashes followed by a space", () => {
      expect(parse("# Title\n### Sub *x*\n####### seven\n#tag")).toEqual([
        { type: "heading", level: 1, spans: [t("Title")] },
        { type: "heading", level: 3, spans: [t("Sub "), t("x", { italic: true })] },
        p(t("####### seven\n#tag")),
      ]);
    });

    it("drops a heading's closing hashes", () => {
      expect(parse("## Title ##\n# C#")).toEqual([
        { type: "heading", level: 2, spans: [t("Title")] },
        { type: "heading", level: 1, spans: [t("C#")] },
      ]);
    });

    it("keeps a fenced code block verbatim, with its language, markdown and HTML untouched", () => {
      expect(parse("before\n```rust\nlet x = **y**;\n<b>z</b>\n```\nafter")).toEqual([
        p(t("before")),
        { type: "code", lang: "rust", text: "let x = **y**;\n<b>z</b>" },
        p(t("after")),
      ]);
    });

    it("an unclosed fence runs to the end, as the terminal UI draws it", () => {
      expect(parse("```\nstill code\n\nmore")).toEqual([{ type: "code", lang: "", text: "still code\n\nmore" }]);
    });

    it("a fence closes only on a run at least as long as its opener", () => {
      expect(parse("````\n```\ninner\n````")).toEqual([{ type: "code", lang: "", text: "```\ninner" }]);
    });

    it("reads bullet and numbered lists, with nesting by indent", () => {
      expect(parse("- one\n- two **b**\n  - inner\n\n1. first\n2) second\n10. tenth")).toEqual([
        {
          type: "list",
          ordered: false,
          items: [
            { depth: 0, marker: "•", spans: [t("one")] },
            { depth: 0, marker: "•", spans: [t("two "), t("b", { bold: true })] },
            { depth: 1, marker: "•", spans: [t("inner")] },
          ],
        },
        {
          type: "list",
          ordered: true,
          items: [
            { depth: 0, marker: "1.", spans: [t("first")] },
            { depth: 0, marker: "2.", spans: [t("second")] },
            { depth: 0, marker: "10.", spans: [t("tenth")] },
          ],
        },
      ]);
    });

    it("a line under a list item that is not an item continues it", () => {
      expect(parse("- one\n  carries on")).toEqual([
        { type: "list", ordered: false, items: [{ depth: 0, marker: "•", spans: [t("one\ncarries on")] }] },
      ]);
    });

    it("reads block quotes", () => {
      expect(parse("> quoted *it*\n> more\n\nplain")).toEqual([
        { type: "quote", spans: [t("quoted "), t("it", { italic: true }), t("\nmore")] },
        p(t("plain")),
      ]);
    });

    it("an empty text is no blocks", () => {
      expect(parse("")).toEqual([]);
      expect(parse("\n\n  \n")).toEqual([]);
    });
  });

  describe("spans", () => {
    it("reads bold, italic and inline code", () => {
      expect(inline("a **b** *c* _d_ `e`")).toEqual([
        t("a "),
        t("b", { bold: true }),
        t(" "),
        t("c", { italic: true }),
        t(" "),
        t("d", { italic: true }),
        t(" "),
        t("e", { code: true }),
      ]);
    });

    it("nests bold and italic", () => {
      expect(inline("**bold *both* bold**")).toEqual([
        t("bold ", { bold: true }),
        t("both", { bold: true, italic: true }),
        t(" bold", { bold: true }),
      ]);
    });

    it("leaves underscores inside words alone", () => {
      expect(inline("snake_case_name and __init__")).toEqual([t("snake_case_name and "), t("init", { bold: true })]);
    });

    it("leaves an unmatched delimiter as text", () => {
      expect(inline("**open and * lone")).toEqual([t("**open and * lone")]);
      expect(inline("2 * 3 * 4")).toEqual([t("2 * 3 * 4")]);
    });

    it("code spans take longer backtick runs and nothing inside them is markup", () => {
      expect(inline("``a ` **b**`` then `c`")).toEqual([t("a ` **b**", { code: true }), t(" then "), t("c", { code: true })]);
      expect(inline("`unclosed **b**")).toEqual([t("`unclosed "), t("b", { bold: true })]);
    });

    it("a link is its text with the URL beside it, as data", () => {
      expect(inline("see [the docs](https://example.com/a?b=1) now")).toEqual([
        t("see "),
        t("the docs", { url: "https://example.com/a?b=1" }),
        t(" now"),
      ]);
      expect(inline("[x](javascript:alert(1))")).toEqual([t("x", { url: "javascript:alert(1" }), t(")")]);
    });

    it("a bracket that does not make a link is text", () => {
      expect(inline("[a] (b) [c](d e)")).toEqual([t("[a] (b) [c](d e)")]);
    });

    it("backslash escapes punctuation", () => {
      expect(inline("\\*not\\* \\[x](y)")).toEqual([t("*not* [x](y)")]);
    });

    it("HTML is text", () => {
      const html = '<b>hi</b><script>alert(1)</script><img src=x onerror="y">';
      expect(parse(html)).toEqual([p(t(html))]);
    });
  });

  describe("pathological input", () => {
    // How long each takes is held by `parse.timing.ts`; here, that none throws.
    it("parses each of the inputs built to break a parser, without throwing", () => {
      for (const [, make] of PATHOLOGICAL_MARKDOWN) {
        const input = make();
        expect(() => parse(input)).not.toThrow();
      }
    });

    it("a 1 MB backtick run inside a line is plain text, whole", () => {
      const input = "a " + "`".repeat(1_000_000);
      const blocks = parse(input);
      expect(blocks).toHaveLength(1);
      const [block] = blocks;
      expect(block?.type === "paragraph" ? block.spans.map((s) => s.text).join("") : null).toBe(input);
    });
  });
});

describe("a long text's kept start", () => {
  const { clearStarts, inline, inlineWhole, keptOf } = jest.requireActual<typeof import("./parse")>("./parse");
  // Words, and every mark that opens or closes something, some never closed.
  const WORDS = ["[earlier output is on the Mac]\n", "[x](y ", "[x]( ", "[x] ", "[x]", "word ", "more words ", "**bold** ", "*soft* ", "`code` ", "[a link](https://x.y/z) ", "_under_ ", "**open ", "close** ", "` ", "[ ", "] ", "( ", "\\* ", "snake_case ", "a * b ", "*", "_", "`", "\n", "  "];

  it("keeps a start past a closed bracket, like the line over a reply whose start was cut", () => {
    clearStarts();
    let text = "[earlier output is on the Mac]\n";
    for (let k = 0; k < 400; k++) text += `chunk ${k} streamed text `;
    inline(text);
    const spans = inline((text += "more "));
    expect(spans).toEqual(inlineWhole(text));
    expect(spans).toHaveLength(1);
    expect(keptOf(text)).toBeGreaterThan(text.length - 2_048);
  });

  it("gives the spans of the whole text, chunk after chunk, whatever the text holds", () => {
    let seed = 7;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648);
    for (let run = 0; run < 6; run++) {
      clearStarts();
      let text = "";
      for (let k = 0; k < 1_500; k++) {
        // Mostly plain words, so that starts get kept; marks now and then.
        text += next() % 10 < 7 ? `w${k} streamed text ` : (WORDS[next() % WORDS.length] ?? "");
        if (k % 7 === 0) expect(inline(text)).toEqual(inlineWhole(text));
      }
    }
  });
});
