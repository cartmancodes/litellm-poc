/** The bytes `TextEncoder` would write for `text`, counted without allocating a copy. A lone
 * surrogate counts 3 (the encoder writes U+FFFD for it). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length && isLow(text.charCodeAt(i + 1))) {
      bytes += 4; // a surrogate pair is one character of four bytes
      i += 1;
    } else bytes += 3; // the rest of the BMP, and a lone surrogate
  }
  return bytes;
}

const isLow = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;
