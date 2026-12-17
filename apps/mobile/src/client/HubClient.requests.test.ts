import { deliverBatch, delivered, event, ready, rig, type Rig } from "../testing/clientRig";
import { utf8Length } from "../util/utf8";
import { WRONG } from "../words";
import { REQUEST_TIMEOUT_MS, Refusal } from "./HubClient";

/** `ms` of a link that speaks every second (events of a session nobody wants: heard, then dropped). */
let noise = 0;
const chatter = (r: Rig, ms: number) => {
  for (let t = 0; t < ms; t += 1_000) {
    r.sockets.last.receive(event("unwanted", "z", ++noise));
    r.clock.advance(Math.min(1_000, ms - t));
  }
};

describe("requests", () => {
  it("requests_resolve_on_ack_and_reject_on_refused_with_code", async () => {
    const r = rig();
    ready(r);
    const socket = r.sockets.last;

    const first = r.client.request({ type: "prompt", session: "s1", text: "hi" });
    const second = r.client.request({ type: "cancel", session: "s1" });
    const [one, two] = socket.commandsOf("prompt").concat(socket.commandsOf("cancel"));
    expect(one).toMatchObject({ v: 1, type: "prompt", session: "s1", text: "hi" });
    expect(one?.req).not.toBe(two?.req);

    // Answers may come in any order.
    socket.receive({ type: "refused", req: two?.req, code: "turn_open", reason: "A turn is running" });
    socket.receive({ type: "ack", req: one?.req, message: "queued" });
    await expect(first).resolves.toMatchObject({ type: "ack", message: "queued" });
    const refusal = await second.catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(Refusal);
    expect(refusal).toMatchObject({ code: "turn_open", message: "A turn is running" });

    // Answers are consumed, not forwarded as transcript traffic.
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions"]);
  });

  it("a refusal's reason is cleaned of escapes and clipped, for requests and subscribes", async () => {
    const hostile = "\u001b[2J\u001b]0;pwned\u0007Not \u202eallowed" + "!".repeat(10_000);
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "end", session: "s" });
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("end")[0]?.req, code: "not_allowed", reason: hostile });
    const refusal = (await pending.catch((e: unknown) => e)) as Refusal;
    expect(refusal.message.startsWith("Not allowed!")).toBe(true);
    expect(refusal.message.length).toBe(512);

    const failed: string[] = [];
    r.client.onSubscribeFailed((_s, f) => failed.push(f.message));
    r.client.subscribe("s1");
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("subscribe")[0]?.req, code: "invalid", reason: hostile });
    expect(failed).toHaveLength(1);
    expect(failed[0]?.startsWith("Not allowed!")).toBe(true);
    expect(failed[0]?.length).toBe(512);
    // A pairing's refusal is cleaned the same way (pairing.test.ts).
  });

  it("a commit's refusal keeps the hub's 2,000 characters whole, emoji too: a hook's words, as the hub clipped them", async () => {
    const r = rig();
    ready(r);
    // The hub keeps the last 2,000 characters (scalars) behind "…": 3,996 UTF-16 units here.
    const words = `…${"🙂".repeat(1_996)}END`;
    expect(Array.from(words)).toHaveLength(2_000);
    const pending = r.client.request({ type: "commit", session: "s", message: "Fix it" });
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("commit")[0]?.req, code: "not_allowed", reason: words });
    const refusal = (await pending.catch((e: unknown) => e)) as Refusal;
    expect(refusal.message).toBe(words);
    // Past what the hub sends, it is still clipped.
    const longer = r.client.request({ type: "commit", session: "s", message: "Fix it" });
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("commit")[1]?.req, code: "not_allowed", reason: "x".repeat(9_000) });
    expect(((await longer.catch((e: unknown) => e)) as Refusal).message.length).toBe(4_000);
    // Any other command's refusal is still a short one.
    const other = r.client.request({ type: "diff", session: "s", path: "a" });
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("diff")[0]?.req, code: "unavailable", reason: words });
    // 512 units at most, an emoji never cut in two.
    expect(((await other.catch((e: unknown) => e)) as Refusal).message).toBe(`…${"🙂".repeat(255)}`);
  });

  it("a recent frame answers its request", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "recent" });
    const req = r.sockets.last.commandsOf("recent")[0]?.req;
    r.sockets.last.receive({ type: "recent", req, items: [] });
    await expect(pending).resolves.toMatchObject({ type: "recent", items: [] });
  });

  const OSC_PATH = "src/\u001b]8;;https://evil.test\u0007a.ts\u001b]8;;\u0007";
  it("a changes frame answers its request, its strings cleaned and its numbers whole", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "changes", session: "s" });
    const req = r.sockets.last.commandsOf("changes")[0]?.req;
    expect(r.sockets.last.commandsOf("changes")[0]).toEqual({ v: 1, type: "changes", req, session: "s" });
    r.sockets.last.receive({
      type: "changes",
      req,
      branch: "feat\u001b[31m/x\u202e",
      upstream: "origin/\u0007feat",
      ahead: 2.7,
      behind: -3,
      more: "9",
      files: [
        { path: OSC_PATH, add: 3, del: 1, binary: false, status: "M" },
        { path: "b\u200fc.png", add: -1, del: Number.MAX_VALUE, binary: true, status: "A" },
        { path: "weird", add: 1, del: 0, binary: "yes", status: "Z" },
        { path: 7, add: 1, del: 0, binary: false, status: "M" },
        "not a file",
      ],
    });
    await expect(pending).resolves.toEqual({
      v: 1,
      type: "changes",
      req,
      branch: "feat/x",
      upstream: "origin/feat",
      ahead: 2,
      behind: 0,
      more: 0,
      files: [
        // The hub's own path is kept beside the cleaned one, exactly, to ask for its diff by.
        { path: "src/a.ts", raw: OSC_PATH, add: 3, del: 1, binary: false, status: "M" },
        { path: "bc.png", raw: "b\u200fc.png", add: 0, del: Number.MAX_SAFE_INTEGER, binary: true, status: "A" },
        { path: "weird", raw: "weird", add: 1, del: 0, binary: false, status: "?" },
      ],
    });
  });

  it("a changes frame keeps a raw path up to the hub's 4,096 characters, and drops a longer one", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "changes", session: "s" });
    const req = r.sockets.last.commandsOf("changes")[0]?.req;
    const longest = `\u200b${"a".repeat(4_095)}`;
    r.sockets.last.receive({
      type: "changes",
      req,
      ahead: 0,
      behind: 0,
      more: 0,
      files: [
        { path: longest, add: 1, del: 0, binary: false, status: "M" },
        { path: "b".repeat(4_097), add: 1, del: 0, binary: false, status: "M" },
      ],
    });
    const frame = (await pending) as { files: { path: string; raw: string }[] };
    expect(frame.files).toHaveLength(1);
    expect(frame.files[0]?.raw).toBe(longest);
    expect(frame.files[0]?.path).toBe("a".repeat(4_095));
  });

  it("a changes frame with no branch says so", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "changes", session: "s" });
    const req = r.sockets.last.commandsOf("changes")[0]?.req;
    r.sockets.last.receive({ type: "changes", req, ahead: 0, behind: 0, files: [], more: 0 });
    await expect(pending).resolves.toMatchObject({ type: "changes", branch: null, upstream: null, files: [] });
  });

  it("a diff frame answers its request, its text cleaned with its newlines kept", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "diff", session: "s", path: "src/a.ts" });
    const req = r.sockets.last.commandsOf("diff")[0]?.req;
    expect(r.sockets.last.commandsOf("diff")[0]).toEqual({ v: 1, type: "diff", req, session: "s", path: "src/a.ts" });
    r.sockets.last.receive({
      type: "diff",
      req,
      path: "src/\u001b[2Ja.ts",
      text: "@@ -1 +1 @@\r\n-old\u001b]0;title\u0007\n+new\u202e\tx\n",
      clipped: true,
      binary: 1,
    });
    await expect(pending).resolves.toEqual({
      v: 1,
      type: "diff",
      req,
      path: "src/a.ts",
      text: "@@ -1 +1 @@\n-old\n+new    x\n",
      clipped: true,
      binary: false,
    });
  });

  it("a changes or diff frame of the wrong shape is not an answer", async () => {
    const r = rig();
    ready(r);
    let outcome: unknown = "pending";
    void r.client.request({ type: "changes", session: "s" }).then((x) => (outcome = x));
    const req = r.sockets.last.commandsOf("changes")[0]?.req;
    r.sockets.last.receive({ type: "changes", req, files: "none" });
    r.sockets.last.receive({ type: "diff", req, path: "a", text: 5 });
    await Promise.resolve();
    expect(outcome).toBe("pending");
    r.sockets.last.receive({ type: "changes", req, ahead: 0, behind: 0, files: [], more: 0 });
    await Promise.resolve();
    expect(outcome).toMatchObject({ type: "changes" });
  });

  it("an answer of the wrong kind is refused", async () => {
    const r = rig();
    ready(r);
    const asked = r.client.request({ type: "changes", session: "s" });
    const req = r.sockets.last.commandsOf("changes")[0]?.req;
    r.sockets.last.receive({ type: "ack", req, message: "ok" });
    await expect(asked).rejects.toMatchObject({ code: "invalid", message: WRONG });
  });

  it("a command the hub acks is refused when a recent, changes or diff frame answers it", async () => {
    const r = rig();
    ready(r);
    const asked = r.client.request({ type: "end", session: "s" });
    const req = r.sockets.last.commandsOf("end")[0]?.req;
    r.sockets.last.receive({ type: "recent", req, items: [] });
    await expect(asked).rejects.toMatchObject({ code: "invalid", message: WRONG });
    // So is a diff asked for and answered with a listing.
    const diff = r.client.request({ type: "diff", session: "s", path: "a" });
    r.sockets.last.receive({ type: "changes", req: r.sockets.last.commandsOf("diff")[0]?.req, ahead: 0, behind: 0, files: [], more: 0 });
    await expect(diff).rejects.toMatchObject({ code: "invalid", message: WRONG });
    // Neither answer is passed on as traffic, and the link is kept.
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions"]);
    expect(r.client.state).toBe("ready");
  });

  it("a late answer is still dropped", async () => {
    const r = rig();
    ready(r);
    const asked = r.client.request({ type: "changes", session: "s" });
    const req = r.sockets.last.commandsOf("changes")[0]?.req;
    chatter(r, REQUEST_TIMEOUT_MS); // the link is alive
    await expect(asked).rejects.toMatchObject({ code: "lost" });
    expect(() => r.sockets.last.receive({ type: "changes", req, files: [], more: 0 })).not.toThrow();
    expect(r.client.state).toBe("ready");
  });

  it("a late changes or diff answer is dropped, not delivered", async () => {
    const r = rig();
    ready(r);
    const changes = r.client.request({ type: "changes", session: "s" }).catch((e: unknown) => e);
    const diff = r.client.request({ type: "diff", session: "s", path: "a" }).catch((e: unknown) => e);
    chatter(r, REQUEST_TIMEOUT_MS);
    await expect(changes).resolves.toMatchObject({ code: "lost" });
    await expect(diff).resolves.toMatchObject({ code: "lost" });
    const changesReq = r.sockets.last.commandsOf("changes")[0]?.req;
    const diffReq = r.sockets.last.commandsOf("diff")[0]?.req;
    r.sockets.last.receive({ type: "changes", req: changesReq, ahead: 0, behind: 0, files: [], more: 0 });
    r.sockets.last.receive({ type: "diff", req: diffReq, path: "a", text: "", clipped: false, binary: false });
    // An answer to nothing asked is dropped too.
    r.sockets.last.receive({ type: "changes", req: 9_999, ahead: 0, behind: 0, files: [], more: 0 });
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions"]);
  });

  it("a refusal without a code is invalid", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "end", session: "s" });
    r.sockets.last.receive({ type: "refused", req: r.sockets.last.commandsOf("end")[0]?.req, reason: "no" });
    await expect(pending).rejects.toMatchObject({ code: "invalid" });
  });

  it("requests_time_out_after_45s: past the hub's own 30 s deadline and its sweep", async () => {
    expect(REQUEST_TIMEOUT_MS).toBe(45_000);
    const r = rig();
    ready(r);
    let outcome: unknown = "pending";
    r.client.request({ type: "prompt", session: "s", text: "x" }).catch((e: unknown) => (outcome = e));
    chatter(r, 44_999);
    await Promise.resolve();
    expect(outcome).toBe("pending");
    r.clock.advance(1);
    await Promise.resolve();
    expect(outcome).toBeInstanceOf(Refusal);
    expect(outcome).toMatchObject({ code: "lost" }); // sent, outcome unknown
    // The link spoke within the last 10 s: it is alive, and kept.
    expect(r.sockets.all).toHaveLength(1);
    expect(r.sockets.last.closed).toBe(false);
    expect(r.states.at(-1)).toBe("ready");
    // A late answer, ack or refusal, is dropped, not shown as traffic.
    const req = r.sockets.all[0]?.commandsOf("prompt")[0]?.req;
    r.sockets.all[0]?.receive({ type: "ack", req, message: "late" });
    r.sockets.all[0]?.receive({ type: "refused", req, code: "busy", reason: "late" });
    deliverBatch(r);
    expect(delivered(r).map((f) => f.type)).toEqual(["sessions"]);
  });

  it("a request that the hub times out is answered by the hub's refusal, and keeps the link", async () => {
    const r = rig();
    ready(r);
    const pending = r.client.request({ type: "recent" }).catch((e: unknown) => e);
    const req = r.sockets.last.commandsOf("recent")[0]?.req;
    chatter(r, 31_000); // the hub's 30 s, its 1 s sweep
    r.sockets.last.receive({ type: "refused", req, code: "timeout", reason: "The session did not answer in time" });
    await expect(pending).resolves.toMatchObject({ code: "timeout" });
    expect(r.sockets.all).toHaveLength(1);
    expect(r.sockets.last.closed).toBe(false);
    expect(r.states.at(-1)).toBe("ready");
  });

  it("a request that times out on a quiet link takes the link for dead: it reconnects and resumes from the cursors", async () => {
    const r = rig();
    ready(r);
    r.client.subscribe("s1");
    const first = r.sockets.last;
    first.receive({ type: "subscribed", session: "s1", from: "start", journals: ["a"] });
    first.receive(event("s1", "a", 1));
    first.receive(event("s1", "a", 2));
    deliverBatch(r);
    const other = r.client.request({ type: "cancel", session: "s1" });
    chatter(r, 10_000);
    const timedOut = r.client.request({ type: "prompt", session: "s1", text: "x" });
    const errors = [other.catch((e: unknown) => e), timedOut.catch((e: unknown) => e)];
    chatter(r, 24_000); // heard last near 34 s: the ping it would send is not due before 59 s
    r.clock.advance(11_000); // the first request's 45 s are up, after 10 s and more of silence
    await expect(errors[0]).resolves.toMatchObject({ code: "lost" });
    // The old socket is closed at once, and whatever else waited on it is lost too.
    expect(first.closed).toBe(true);
    await expect(errors[1]).resolves.toMatchObject({ code: "lost" });
    expect(r.states.at(-1)).toBe("offline");
    // The normal backoff, then a new socket that says hello and resumes after the cursor.
    expect(r.sockets.all).toHaveLength(1);
    r.clock.advance(500);
    expect(r.sockets.all).toHaveLength(2);
    const second = r.sockets.last;
    second.open();
    second.receive({ type: "welcome", device: "iPhone" });
    expect(second.commandsOf("subscribe").map((c) => [c.session, c.after])).toEqual([["s1", { journal: "a", seq: 2 }]]);
    // The old socket's late words change nothing.
    first.receive(event("s1", "a", 3));
    first.drop();
    expect(r.states.at(-1)).toBe("ready");
  });

  it("rejects at once when offline, and when the link drops with a request waiting", async () => {
    const r = rig();
    await expect(r.client.request({ type: "cancel", session: "s" })).rejects.toMatchObject({ code: "unsent" });
    ready(r);
    const waiting = r.client.request({ type: "cancel", session: "s" });
    r.sockets.last.drop();
    await expect(waiting).rejects.toMatchObject({ code: "lost" });
    expect(r.sockets.last.commandsOf("cancel")).toHaveLength(1);
  });

  it("refuses as too_large, never sending, a command whose frame would pass the hub's MAX_MESSAGE, and keeps the link", async () => {
    const r = rig();
    ready(r);
    // 20,000 ESCs are 20,000 bytes of text, within the prompt limit, but each is `\u001b` (6
    // bytes) in the JSON: a 120 KB frame the hub would refuse by ending the channel.
    const text = "\u001b".repeat(20_000);
    expect(utf8Length(text)).toBeLessThan(65_536);
    await expect(r.client.request({ type: "prompt", session: "s", text })).rejects.toMatchObject({ code: "too_large" });
    expect(r.sockets.last.commandsOf("prompt")).toHaveLength(0);
    expect(r.sockets.last.closed).toBe(false);
    expect(r.states.at(-1)).toBe("ready");
    // A command that fits still goes.
    void r.client.request({ type: "prompt", session: "s", text: "hi" }).catch(() => undefined);
    expect(r.sockets.last.commandsOf("prompt")).toHaveLength(1);
  });

  it("a request is not sent before the hello is answered", async () => {
    const r = rig();
    r.client.start();
    r.sockets.last.open();
    await expect(r.client.request({ type: "cancel", session: "s" })).rejects.toMatchObject({ code: "unsent" });
    expect(r.sockets.last.commandsOf("cancel")).toHaveLength(0);
  });

  it("a socket that throws on send leaves the request unsent", async () => {
    const r = rig();
    ready(r);
    r.sockets.last.send = () => {
      throw new Error("closed");
    };
    await expect(r.client.request({ type: "cancel", session: "s" })).rejects.toMatchObject({ code: "unsent" });
    expect(r.clock.pending).toBe(1); // the keepalive; the request left no timer
  });
});
