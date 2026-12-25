// The pairing exchange, on a socket of its own: `pair` with the one-time secret, the hub's
// `pair_code` handed on, then `paired` or a refusal. HubClient.pair makes the socket and the req.
import { PROTOCOL_VERSION } from "../protocol";
import type { Schedule } from "../util/schedule";
import { NO_ANSWER, UNREACHABLE } from "../words";
import { parseFrame } from "./frames";
import { Refusal, refusalOf, type Socket } from "./types";

/** How long a pairing waits for `paired`: the two minutes the owner has to answer at the Mac, and a
 * margin. */
export const PAIR_TIMEOUT_MS = 130_000;
/** How long a pairing waits for its channel to open (the Noise handshake through the relay): the
 * hub's own deadline from a phone's connect to its first frame (`FIRST_FRAME_WITHIN`,
 * crates/octet-hub/src/relay.rs), past which the hub has let the connection go. */
export const PAIR_HANDSHAKE_TIMEOUT_MS = 10_000;
/** The relay's close code for a channel no hub holds (crates/octet-relay/src/lib.rs). */
const NO_HUB = 4404;
/** Said when the relay has no hub on the link's channel. A Mac with no phone paired leaves the
 * relay once its link's 10 minutes are up, so that is what an aged link finds; so does a link to a
 * Mac that is asleep or off. Neither the relay nor the phone can tell the two apart. */
export const NOT_WAITING = "This link has expired, or your Mac is offline. A link lasts 10 minutes: run octet pair on the Mac for a new one.";

export interface PairAttempt {
  /** The device's name and the Mac's (as the hub sent it, untrusted) on `paired`; else a `Refusal`. */
  done: Promise<{ device: string; name: string }>;
  /** Ends the attempt now: `done` rejects `lost`. Nothing once it has settled. */
  abort(): void;
}

/**
 * Pairs over `socket`: once its channel opens, sends `pair` as `req` with `cmd`, and hands `onCode`
 * the six digits of the hub's `pair_code` for that req (the code the Mac shows its owner) when it
 * comes; never before. `done` resolves on `paired`, rejects with the hub's refusal, `unsent` when
 * the command cannot be written or the relay has no hub on the channel (its 4404 before the
 * channel opens: `NOT_WAITING`), or `lost`
 * when the socket closes otherwise, its channel has not opened in 10 s, no answer comes in 130 s,
 * or `abort()`. However it ends, the socket is closed, its handlers
 * are taken off and no timer is left.
 */
export function pairOver(
  socket: Socket,
  schedule: Schedule,
  req: number,
  cmd: { secret: string; name: string; platform: string },
  onCode: (code: string) => void,
): PairAttempt {
  let abort = (): void => undefined; // the real one is set as the promise is made, below
  const done = new Promise<{ device: string; name: string }>((resolve, reject) => {
    let settled = false;
    let opened = false;
    const cancelTimer = schedule(() => finish(() => reject(new Refusal("lost", NO_ANSWER))), PAIR_TIMEOUT_MS);
    // Until the channel opens: a handshake that has not finished by the hub's deadline never will.
    let cancelHandshake: (() => void) | null = schedule(() => abort(), PAIR_HANDSHAKE_TIMEOUT_MS);
    const finish = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      cancelTimer();
      cancelHandshake?.();
      cancelHandshake = null;
      socket.onopen = socket.onmessage = socket.onclose = undefined;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
      settle();
    };
    abort = () => finish(() => reject(new Refusal("lost", UNREACHABLE)));

    socket.onopen = () => {
      opened = true;
      cancelHandshake?.();
      cancelHandshake = null;
      const command = { v: PROTOCOL_VERSION, type: "pair", req, secret: cmd.secret, name: cmd.name, platform: cmd.platform };
      try {
        socket.send(JSON.stringify(command));
      } catch {
        finish(() => reject(new Refusal("unsent", UNREACHABLE)));
      }
    };
    socket.onmessage = (text) => {
      const frame = parseFrame(text);
      if (!frame) return;
      if (frame.type === "pair_code" && frame.req === req) {
        try {
          onCode(frame.code);
        } catch {
          // The screen's failure is not the pairing's.
        }
      } else if (frame.type === "paired") {
        const mac = typeof frame.name === "string" ? frame.name : "";
        finish(() => resolve({ device: frame.device, name: mac }));
      } else if (frame.type === "refused") {
        finish(() => reject(refusalOf(frame)));
      }
    };
    // The relay's no-hub close comes before the channel opens, so nothing was sent.
    socket.onclose = (code) => {
      if (code === NO_HUB && !opened) finish(() => reject(new Refusal("unsent", NOT_WAITING)));
      else abort();
    };
  });
  return { done, abort };
}
