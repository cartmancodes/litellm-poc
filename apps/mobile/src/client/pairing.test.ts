import { FakeClock, FakeSocket, TEST_RELAY, channelOf } from "../testing/fakes";
import { REQUEST_TIMEOUT_MS } from "./HubClient";
import { NOT_WAITING, PAIR_HANDSHAKE_TIMEOUT_MS, PAIR_TIMEOUT_MS, pairOver } from "./pairing";
import type { Refusal } from "./types";

/** The phone socket's address: the relay, then the Mac's channel. */
const URL = `${TEST_RELAY}v1/phone/${channelOf("mac")}`;
const REQ = 1;

interface Attempt {
  socket: FakeSocket;
  clock: FakeClock;
  done: Promise<{ device: string; name: string }>;
  abort: () => void;
}

/** A pairing over a socket of its own, as `HubClient.pair` starts one. */
function attempt(secret = "s", name = "p", onCode: (code: string) => void = () => undefined): Attempt {
  const socket = new FakeSocket(URL);
  const clock = new FakeClock();
  const { done, abort } = pairOver(socket, clock.schedule, REQ, { secret, name, platform: "ios" }, onCode);
  return { socket, clock, done, abort };
}

/** The pair command a pairing socket sent. */
const pairOf = (a: Attempt) => a.socket.commandsOf("pair")[0];

describe("pairing", () => {
  it("pairs: says pair with the secret, name and platform, hands over the code, and resolves on paired", async () => {
    const codes: string[] = [];
    const a = attempt("s3cret", "My phone", (code) => codes.push(code));
    expect(a.socket.sent).toEqual([]); // nothing before the channel is open
    a.socket.open();
    expect(a.socket.commands()).toEqual([
      { v: 1, type: "pair", req: REQ, secret: "s3cret", name: "My phone", platform: "ios" },
    ]);
    a.socket.receive({ type: "pair_code", req: pairOf(a)?.req, code: "482913" });
    a.socket.receive({ type: "paired", device: "My phone", name: "studio" });
    await expect(a.done).resolves.toEqual({ device: "My phone", name: "studio" });
    expect(codes).toEqual(["482913"]);
    expect(a.socket.closed).toBe(true);
    expect(a.clock.pending).toBe(0);
    // Nothing listens to the closed socket any more.
    expect([a.socket.onopen, a.socket.onmessage, a.socket.onclose]).toEqual([undefined, undefined, undefined]);
  });

  it("a paired frame with no Mac name gives an empty one", async () => {
    const a = attempt();
    a.socket.open();
    a.socket.receive({ type: "paired", device: "p" });
    await expect(a.done).resolves.toEqual({ device: "p", name: "" });
  });

  it("pair_reports_the_hubs_code_before_paired", async () => {
    const seen: string[] = [];
    const a = attempt("s", "p", (code) => seen.push(`code ${code}`));
    void a.done.then(() => seen.push("paired"));
    a.socket.open();
    const req = pairOf(a)?.req;
    // A code for another req, or one that is not six digits, is not this pairing's.
    a.socket.receive({ type: "pair_code", req: (req as number) + 1, code: "111111" });
    a.socket.receive({ type: "pair_code", req, code: "12345" });
    a.socket.receive({ type: "pair_code", req, code: "12345a" });
    await Promise.resolve();
    expect(seen).toEqual([]);
    a.socket.receive({ type: "pair_code", req, code: "007431" });
    expect(seen).toEqual(["code 007431"]);
    a.socket.receive({ type: "paired", device: "p", name: "mac" });
    await a.done;
    expect(seen).toEqual(["code 007431", "paired"]);
  });

  it("a screen that fails on the code does not fail the pairing", async () => {
    const a = attempt("s", "p", () => {
      throw new Error("unmounted");
    });
    a.socket.open();
    a.socket.receive({ type: "pair_code", req: pairOf(a)?.req, code: "482913" });
    a.socket.receive({ type: "paired", device: "p", name: "mac" });
    await expect(a.done).resolves.toEqual({ device: "p", name: "mac" });
  });

  it("what is not a frame, or not the pairing's, is dropped and the pairing waits on", async () => {
    const a = attempt();
    a.socket.open();
    a.socket.receive("not json");
    a.socket.receive({ type: "pair_code", code: "482913" }); // no req: not a frame
    a.socket.receive({ type: "welcome", device: "p" });
    a.socket.receive({ type: "ack", req: REQ, message: "ok" });
    expect(a.socket.closed).toBe(false);
    a.socket.receive({ type: "paired", device: "p", name: "mac" });
    await expect(a.done).resolves.toEqual({ device: "p", name: "mac" });
  });

  it("pair_waits_130_seconds_and_not_45", async () => {
    expect(PAIR_TIMEOUT_MS).toBe(130_000);
    const a = attempt();
    let settled = false;
    a.done.catch(() => undefined).finally(() => (settled = true));
    a.socket.open();
    a.socket.receive({ type: "pair_code", req: pairOf(a)?.req, code: "482913" });
    a.clock.advance(REQUEST_TIMEOUT_MS);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(a.socket.closed).toBe(false);
    a.clock.advance(PAIR_TIMEOUT_MS - REQUEST_TIMEOUT_MS - 1);
    await Promise.resolve();
    expect(settled).toBe(false);
    a.clock.advance(1);
    await expect(a.done).rejects.toMatchObject({ code: "lost", message: "The Mac did not answer in time" });
    expect(a.socket.closed).toBe(true);
  });

  it("a_pairing_whose_handshake_never_completes_fails_in_10_seconds", async () => {
    // The hub drops a phone not past its first frame 10 s after its connect: a channel that has not
    // opened by then never will (a relay that took the socket and is gone, say).
    expect(PAIR_HANDSHAKE_TIMEOUT_MS).toBe(10_000);
    const a = attempt();
    let settled = false;
    a.done.catch(() => undefined).finally(() => (settled = true));
    a.clock.advance(PAIR_HANDSHAKE_TIMEOUT_MS - 1);
    await Promise.resolve();
    expect(settled).toBe(false);
    a.clock.advance(1);
    await expect(a.done).rejects.toMatchObject({ code: "lost", message: "Can't reach your Mac" });
    expect(a.socket.closed).toBe(true);
    expect(a.clock.pending).toBe(0);
  });

  it("a channel that opens in time is not given up on at 10 seconds", async () => {
    const a = attempt();
    a.socket.open();
    a.clock.advance(PAIR_HANDSHAKE_TIMEOUT_MS);
    expect(a.socket.closed).toBe(false);
    expect(a.clock.pending).toBe(1); // only the wait for paired
    a.socket.receive({ type: "paired", device: "p", name: "mac" });
    await expect(a.done).resolves.toEqual({ device: "p", name: "mac" });
  });

  it("a refused pairing rejects with the hub's code", async () => {
    const a = attempt("bad");
    a.socket.open();
    const req = a.socket.commands()[0]?.req;
    a.socket.receive({ type: "refused", req, code: "unpaired", reason: "Pairing was refused on the Mac" });
    await expect(a.done).rejects.toMatchObject({ name: "Refusal", code: "unpaired", message: "Pairing was refused on the Mac" });
    expect(a.socket.closed).toBe(true);
    expect(a.clock.pending).toBe(0);
  });

  it("a refusal's reason is cleaned of escapes and clipped", async () => {
    const hostile = "\u001b[2J\u001b]0;pwned\u0007Not \u202eallowed" + "!".repeat(10_000);
    const a = attempt("bad");
    a.socket.open();
    a.socket.receive({ type: "refused", req: a.socket.commands()[0]?.req, code: "invalid", reason: hostile });
    const pairRefusal = (await a.done.catch((e: unknown) => e)) as Refusal;
    expect(pairRefusal.message.startsWith("Not allowed!")).toBe(true);
    expect(pairRefusal.message.length).toBe(512);
  });

  it("a pairing that is cut off or silent rejects", async () => {
    const cut = attempt();
    cut.socket.open();
    cut.socket.drop(4404);
    await expect(cut.done).rejects.toMatchObject({ code: "lost" });
    expect(cut.clock.pending).toBe(0);

    const silent = attempt();
    silent.clock.advance(PAIR_TIMEOUT_MS);
    await expect(silent.done).rejects.toMatchObject({ code: "lost" });
    expect(silent.socket.closed).toBe(true);
  });

  it("a relay with no hub on the channel (4404 before it opens) rejects unsent: the link may have expired", async () => {
    const a = attempt();
    a.socket.drop(4404);
    await expect(a.done).rejects.toMatchObject({ code: "unsent", message: NOT_WAITING });
    expect(a.clock.pending).toBe(0);
    expect(a.socket.commands()).toHaveLength(0);
  });

  it("a socket that closes before its channel opens rejects lost", async () => {
    const a = attempt();
    a.socket.drop(1006);
    await expect(a.done).rejects.toMatchObject({ code: "lost", message: "Can't reach your Mac" });
    expect(a.clock.pending).toBe(0);
  });

  it("a pairing whose socket throws on send or close rejects unsent", async () => {
    const a = attempt();
    a.socket.failSend = true;
    a.socket.close = () => {
      throw new Error("closed");
    };
    a.socket.open();
    await expect(a.done).rejects.toMatchObject({ code: "unsent" });
    expect(a.clock.pending).toBe(0);
  });

  it("abort rejects lost, closes the socket and leaves no timer; what comes after is moot", async () => {
    const a = attempt();
    a.socket.open();
    a.abort();
    await expect(a.done).rejects.toMatchObject({ code: "lost", message: "Can't reach your Mac" });
    expect(a.socket.closed).toBe(true);
    expect(a.clock.pending).toBe(0);
    a.abort();
    a.socket.receive({ type: "paired", device: "p", name: "mac" });
    await expect(a.done).rejects.toMatchObject({ code: "lost" });
  });
});
