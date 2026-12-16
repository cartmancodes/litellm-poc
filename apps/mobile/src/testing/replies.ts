// The Mac's answers to the commands a screen sent, on a fake socket. Not imported by the app. A
// test wraps a reply in `act` where the screen is rendered.
import type { RefusalCode } from "../protocol";
import type { FakeSocket } from "./fakes";

/** The commands of `type` the phone sent over `socket`, oldest first. */
export const requests = (socket: FakeSocket, type: string): Record<string, unknown>[] => socket.commandsOf(type);

/** The request number of the newest command of `type` (NaN when there is none). */
export const lastReq = (socket: FakeSocket, type: string): number => Number(requests(socket, type).at(-1)?.req);

/** The Mac accepts the newest command of `type`. */
export const ack = (socket: FakeSocket, type: string, message = "ok"): void =>
  socket.receive({ type: "ack", req: lastReq(socket, type), message });

/** The Mac refuses the newest command of `type`. */
export const refuse = (socket: FakeSocket, type: string, reason: string, code: RefusalCode = "invalid"): void =>
  socket.receive({ type: "refused", req: lastReq(socket, type), reason, code });
