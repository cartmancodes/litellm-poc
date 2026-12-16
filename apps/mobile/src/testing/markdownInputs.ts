// Markdown built to make a parser slow or to make it throw. `parse.test.ts` checks that each parses
// without throwing; `parse.timing.ts` checks that each parses within its budget. Not imported by
// the app.

/** Each input by name, made on demand (several are a megabyte). */
export const PATHOLOGICAL_MARKDOWN: [string, () => string][] = [
  ["10k nested stars", () => "*a ".repeat(10_000) + " a*".repeat(10_000)],
  ["10k stars in a run", () => "*".repeat(10_000)],
  ["10k openers that never close", () => "*a".repeat(10_000)],
  ["10k bold openers and an italic closer each", () => "**a *b".repeat(10_000)],
  ["1 MB of backticks", () => "`".repeat(1_000_000)],
  [
    "1 MB of backtick runs of every length",
    () => {
      let s = "";
      for (let n = 1; s.length < 1_000_000; n++) s += "`".repeat(n) + "x";
      return s;
    },
  ],
  ["10k brackets before one link", () => "[".repeat(10_000) + "a](u)"],
  ["10k links that never close", () => "[a](".repeat(10_000)],
  ["10k list items", () => "- item\n".repeat(10_000)],
  ["10k fences", () => "```\n".repeat(10_000)],
  ["10k quote markers", () => ">".repeat(10_000)],
  ["a heading of 100k spaces", () => "# a" + " ".repeat(100_000) + "x"],
  ["a heading of 50k closing hashes", () => "# a" + " #".repeat(50_000) + " x"],
  ["100k underscores between words", () => "a_".repeat(100_000)],
];
