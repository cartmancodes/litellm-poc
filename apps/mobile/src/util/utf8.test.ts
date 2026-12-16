import { utf8Length } from "./utf8";

describe("utf8Length", () => {
  it("counts what TextEncoder writes", () => {
    for (const text of ["", "a", "é", "中", "😀", "\ud800", "\udc00", "\ud800中", "a\ud83d", "😀\ud800"]) {
      expect([text, utf8Length(text)]).toEqual([text, new TextEncoder().encode(text).length]);
    }
  });

  it("counts each width", () => {
    expect(utf8Length("a")).toBe(1);
    expect(utf8Length("é")).toBe(2);
    expect(utf8Length("€")).toBe(3);
    expect(utf8Length("😀")).toBe(4); // a surrogate pair
  });

  it("counts a lone surrogate as 3 bytes (as TextEncoder's U+FFFD) and does not skip the unit after it", () => {
    expect(utf8Length("\ud800")).toBe(3);
    expect(utf8Length("\udc00")).toBe(3);
    expect(utf8Length("\ud800é")).toBe(3 + 2);
    expect(utf8Length("\ud800\ud800")).toBe(6);
    expect(utf8Length("\udc00𐀀")).toBe(3 + 4);
    for (const text of ["\ud800é", "\ud800\ud800", "a\udc00b", "x\ud83dy😀"]) {
      expect(utf8Length(text)).toBe(new TextEncoder().encode(text).length);
    }
  });
});
