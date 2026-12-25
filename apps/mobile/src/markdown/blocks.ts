// The blocks a reply draws, bounded whatever the reply: its newest `MAX_BLOCKS`, and a count of
// the earlier ones (a streaming reply's newest text is what the user is watching). A finished
// reply is parsed once per text, in a cache bounded by bytes, and from the blocks its stream kept
// when it has one. A streaming reply is parsed as it grows: the blocks before its last whole one
// are kept, and only what came since is parsed again. Plain TypeScript; `Markdown.tsx` draws the
// result.
import { utf8Length } from "../util/utf8";
import { clearStarts, parse, type Block } from "./parse";

/** Blocks one reply draws; the rest are on the Mac. A reply's text is bounded in bytes, but a
 * paragraph can be three of them, and every block is a view. */
export const MAX_BLOCKS = 400;
/** The most text whose blocks are kept for finished replies. */
export const PARSE_CACHE_BYTES = 2 * 1024 * 1024;
/** Streaming replies whose parsed start is kept: the ones on screen, a few at a time. */
const STREAMS_KEPT = 4;

/** What a reply draws: its last blocks, how many it has, and how many earlier ones are not drawn
 * (so the first drawn block is block number `more` of the reply). */
export interface Shown {
  blocks: Block[];
  total: number;
  more: number;
  /** `blocks` in two: those from the reply's start, the same array chunk after chunk while the
   * start does not move (and the one a finished reply keeps from its stream), and those parsed
   * since. Drawn as two lists, so finishing a reply does not draw the first again. */
  parts: [Block[], Block[]];
}

/** The second part of a reply that was not streamed: one empty array, never changed. */
const NONE: Block[] = [];

const shown = (all: Block[]): Shown => {
  const blocks = all.length > MAX_BLOCKS ? all.slice(-MAX_BLOCKS) : all;
  return { blocks, total: all.length, more: all.length - blocks.length, parts: [blocks, NONE] };
};

/** `shown` of `head` then `tail`, without joining them: a chunk costs `MAX_BLOCKS` at most,
 * however many blocks the start of the reply holds. `kept` is the head part drawn last time,
 * reused while it is still the same blocks. */
function shownOf(head: Block[], tail: Block[], kept: Kept | undefined): { out: Shown; kept: Kept } {
  const total = head.length + tail.length;
  const fromTail = Math.min(tail.length, MAX_BLOCKS);
  const fromHead = Math.min(head.length, MAX_BLOCKS - fromTail);
  const part =
    kept && kept.head === head && kept.count === fromHead ? kept.part : head.slice(head.length - fromHead);
  const rest = fromTail === tail.length ? tail : tail.slice(tail.length - fromTail);
  const out: Shown = { blocks: part.concat(rest), total, more: total - fromHead - fromTail, parts: [part, rest] };
  return { out, kept: { head, count: fromHead, part } };
}

/** The head part a streaming reply drew last: from which head blocks, how many, and the array. */
interface Kept {
  head: Block[];
  count: number;
  part: Block[];
}

// Finished replies

/** FlashList recycles a row's component for another reply as the list scrolls, which would
 * otherwise parse each reply again as it comes back into view. Most recent last. */
const PARSED = new Map<string, { shown: Shown; bytes: number }>();
let parsedBytes = 0;

/** A finished reply's blocks, parsed once per text. A reply whose stream was kept is not parsed
 * again from its start: its stream's blocks stay, and only the text after them is parsed. */
export function doneBlocks(text: string): Shown {
  const hit = PARSED.get(text);
  if (hit) {
    PARSED.delete(text);
    PARSED.set(text, hit);
    return hit.shown;
  }
  const stream = takeStream(text);
  const made = stream
    ? shownOf(stream.headBlocks, parse(text.slice(stream.headText.length)), stream.kept).out
    : shown(parse(text));
  const bytes = utf8Length(text);
  if (bytes > PARSE_CACHE_BYTES) return made;
  PARSED.set(text, { shown: made, bytes });
  parsedBytes += bytes;
  for (const [old, { bytes: size }] of PARSED) {
    if (parsedBytes <= PARSE_CACHE_BYTES) break;
    PARSED.delete(old);
    parsedBytes -= size;
  }
  return made;
}

// Streaming replies

interface Stream {
  /** The text up to `head`: whole blocks, ending at the start of a line after a blank one. */
  headText: string;
  headBlocks: Block[];
  kept: Kept;
}
const STREAMS: Stream[] = [];

/** Removes and returns the kept stream with the longest start that `text` begins with: none
 * when no start is a prefix of it (another reply's, or one whose start was dropped). A start
 * ends at a line start after a blank line outside a fence, wherever the text goes on from
 * there, so the blocks of the start and then those of the rest are the blocks of the whole. */
function takeStream(text: string): Stream | undefined {
  let best = -1;
  for (let i = 0; i < STREAMS.length; i++) {
    const s = STREAMS[i];
    if (s && s.headText.endsWith("\n") && text.startsWith(s.headText) && s.headText.length > (STREAMS[best]?.headText.length ?? 0)) best = i;
  }
  return best >= 0 ? STREAMS.splice(best, 1)[0] : undefined;
}

/** Fences open and close as `parse` sees them: `^ {0,3}` then three or more backticks or tildes. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Where `text` can be cut, at or after `from` (a line start where `parse` holds nothing open):
 * the start of the line after the last whole blank line outside a fence. `parse` closes every
 * block at a blank line outside a fence, so the blocks of the text before the cut, then those of
 * the text after it, are the blocks of the whole. A line still growing (no newline yet) is
 * never a cut.
 */
function cutAt(text: string, from: number): number {
  let cut = from;
  let fence: string | null = null;
  let i = from;
  for (;;) {
    const nl = text.indexOf("\n", i);
    if (nl < 0) return cut;
    const raw = text.slice(i, nl);
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (fence !== null) {
      const close = FENCE.exec(line);
      const mark = close?.[1];
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.slice(close[0].length).trim() === "") fence = null;
    } else if (line.trim() === "") {
      cut = nl + 1;
    } else {
      const open = FENCE.exec(line);
      const mark = open?.[1];
      // A backtick fence's info string has no backtick: "```a```" is inline code.
      if (mark && (mark[0] !== "`" || !line.slice(open[0].length).includes("`"))) fence = mark;
    }
    i = nl + 1;
  }
}

/** How many blocks of `text` end before its end: those of a reply's start that is cut off at
 * `text`'s end, the last one not counted when what follows goes on with it. */
export function wholeBlocks(text: string): number {
  const blocks = parse(text).length;
  return blocks > 0 && cutAt(text, 0) < text.length ? blocks - 1 : blocks;
}

/** A streaming reply's blocks. A chunk parses only the text since the reply's last whole block,
 * so it costs the same however long the reply has grown. */
export function streamBlocks(text: string): Shown {
  // The longest kept start this text still begins with; none when the start was dropped.
  const prev = takeStream(text);
  let head = prev?.headText.length ?? 0;
  let headBlocks = prev?.headBlocks ?? [];
  const cut = cutAt(text, head);
  if (cut > head) {
    headBlocks = headBlocks.concat(parse(text.slice(head, cut)));
    head = cut;
  }
  // The start's blocks are the same objects chunk after chunk: drawn by their place in the
  // reply, only the new and the growing one draw again.
  const { out, kept } = shownOf(headBlocks, parse(text.slice(head)), prev?.kept);
  STREAMS.push({ headText: text.slice(0, head), headBlocks, kept });
  if (STREAMS.length > STREAMS_KEPT) STREAMS.shift();
  return out;
}

// A streaming reply's growing block, in pieces

/** A streaming block is drawn in pieces of at least this many characters, at most twice it. */
export const PIECE_CHARS = 1_024;

const SPACE = /\s/;

/**
 * Where a streaming block's text is cut into the pieces it is drawn in: the end of each piece but
 * the last. A text view is laid out and drawn whole whenever its text changes, so a block drawn as
 * one view costs its whole length on every chunk; drawn in pieces, only the last one, which grows,
 * draws again. A piece ends after the first line break past `PIECE_CHARS`; with none in a window
 * of `2 × PIECE_CHARS`, after the window's last space, else at the window's end. Each end depends
 * only on the text before it, so as the text grows no piece but the last ever changes, and the
 * ends after a known one (`from`) are found from it.
 */
export function pieceEnds(text: string, from = 0): number[] {
  const ends: number[] = [];
  let start = from;
  for (;;) {
    const nl = text.indexOf("\n", start + PIECE_CHARS - 1);
    if (nl >= 0 && nl < start + 2 * PIECE_CHARS) {
      start = nl + 1;
    } else {
      const window = start + 2 * PIECE_CHARS;
      if (text.length <= window) return ends; // the rest is the last piece: it may still grow
      let end = window;
      while (end > start + PIECE_CHARS && !SPACE.test(text[end - 1] ?? "")) end--;
      if (end === start + PIECE_CHARS) {
        end = window;
        const c = text.charCodeAt(end - 1);
        if (c >= 0xd800 && c <= 0xdbff) end--; // never between the halves of a character
      }
      start = end;
    }
    if (start >= text.length) return ends; // a piece ends where the text does: nothing after it yet
    ends.push(start);
  }
}

/** Growing blocks whose pieces are kept: the ones on screen, a few at a time. */
const PIECES_KEPT = 8;
const PIECES: { kind: string; text: string; parts: unknown[] }[] = [];

/**
 * The pieces before the last of a growing block whose plain text is `plain`, each made by
 * `make(from, to)`, and where the last one starts. Those made for the block's last chunk are kept,
 * of each `kind`, while its text still begins with theirs: a chunk makes only what came since.
 */
export function closedPieces<P>(kind: string, plain: string, make: (from: number, to: number) => P): { parts: P[]; end: number } {
  let at = -1;
  for (let i = 0; i < PIECES.length; i++) {
    const k = PIECES[i];
    if (k && k.kind === kind && plain.startsWith(k.text) && (at < 0 || k.text.length > (PIECES[at]?.text.length ?? 0))) at = i;
  }
  const kept = at >= 0 ? PIECES.splice(at, 1)[0] : undefined;
  let text = kept?.text ?? "";
  let parts = (kept?.parts ?? []) as P[];
  const more = pieceEnds(plain, text.length);
  if (more.length > 0) {
    parts = parts.slice();
    let from = text.length;
    for (const end of more) {
      parts.push(make(from, end));
      from = end;
    }
    text = plain.slice(0, from);
  }
  if (text !== "") {
    PIECES.push({ kind, text, parts });
    if (PIECES.length > PIECES_KEPT) PIECES.shift();
  }
  return { parts, end: text.length };
}

/** Bytes of text whose blocks the finished-reply cache holds. */
export const cachedBytes = (): number => parsedBytes;

/** Forgets every parsed reply: on a reset of the store (unpair, or another Mac). */
export function clearParsed(): void {
  PARSED.clear();
  parsedBytes = 0;
  STREAMS.length = 0;
  PIECES.length = 0;
  clearStarts();
}
