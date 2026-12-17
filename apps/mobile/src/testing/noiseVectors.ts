// The hub's Noise test vectors and the seeded input the channel's fuzz tests draw from, shared by
// `noise.test.ts` (a few rounds, in the main run) and `noise.timing.ts` (many rounds, in the timed
// run). Not imported by the app.
import { readFileSync } from "node:fs";
import path from "node:path";

import { initiate, newKeyPair, type Channel } from "../client/noise";

/** The hub's handshake and transport messages, made by snow (crates/octet-hub/src/secure.rs). */
interface Vectors {
  pattern: string;
  prologue: string;
  hub_static_private: string;
  hub_static_public: string;
  phone_static_private: string;
  phone_static_public: string;
  phone_ephemeral_private: string;
  message1: string;
  message2: string;
  transport: { from: "phone" | "hub"; plain: string; cipher: string }[];
}

const VECTORS = path.resolve(__dirname, "..", "..", "..", "..", "crates", "octet-hub", "tests", "data", "noise-vectors.json");
export const vectors = JSON.parse(readFileSync(VECTORS, "utf8")) as Vectors;

export const bytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));
export const concat = (parts: Uint8Array[]): Uint8Array => Uint8Array.from(Buffer.concat(parts));
/** A `random` that always gives (a copy of) `data`. */
export const fixed = (data: Uint8Array) => (): Uint8Array => data.slice();

/** The hub's handshake answer, in bytes. */
export const SECOND_BYTES = 48;

/** A mulberry32 sequence from `seed`: the same numbers, unsigned 32-bit, every run. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return (z ^ (z >>> 14)) >>> 0;
  };
}

/** `n` bytes from `next`. */
export const seededBytes = (next: () => number, n: number): Uint8Array => Uint8Array.from({ length: n }, () => next() & 0xff);

/** The phone's handshake from the vectors, with their fixed ephemeral key. */
export const vectorHandshake = () =>
  initiate(
    newKeyPair(fixed(bytes(vectors.phone_static_private))),
    bytes(vectors.hub_static_public),
    fixed(bytes(vectors.phone_ephemeral_private)),
  );

/** `rounds` of random and mutated second messages, from a fixed seed: none makes a channel, and
 * none throws. Null is the module's one refusal. */
export function refuseMutatedSecondMessages(rounds: number): void {
  const next = seeded(0x6f637465);
  const good = bytes(vectors.message2);
  expect(vectorHandshake().finish(good)).not.toBeNull();
  for (let round = 0; round < rounds; round++) {
    const at = next() % SECOND_BYTES;
    let message: Uint8Array;
    if (round % 4 === 0) message = seededBytes(next, next() % 100); // random, of any length
    else if (round % 4 === 1) message = seededBytes(next, SECOND_BYTES); // random, the right length
    else if (round % 4 === 2) {
      message = good.slice(); // the good one replayed, with one bit flipped
      message[at] = (message[at] ?? 0) ^ (1 << next() % 8);
    } else {
      // The good one cut short, or run on.
      message = next() % 2 === 0 ? good.slice(0, at) : concat([good, seededBytes(next, 1 + (next() % 32))]);
    }
    let channel: Channel | null | undefined;
    expect(() => (channel = vectorHandshake().finish(message))).not.toThrow();
    expect([round, channel]).toEqual([round, null]);
  }
}
