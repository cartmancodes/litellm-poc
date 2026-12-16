// The Changes screen's listing and diff queue (changesLoader.ts), driven by hand: a `Send` whose
// answers the test gives, and a clock that moves only when told to.
import { act, render, renderHook } from "@testing-library/react-native";
import { createElement, StrictMode } from "react";

import * as changesWords from "./changes";
import { ChangesLoader, useChangesLoader } from "./changesLoader";
import type { ListedFile } from "./client/answers";
import { Refusal, type RequestBody } from "./client/types";
import { LOST } from "./send";
import { settle } from "./testing/async";
import { FakeClock, stubSend } from "./testing/fakes";

const { BUSY_RETRY_MS, NOT_A_REPOSITORY } = changesWords;

const file = (path: string, extra: Partial<ListedFile> = {}): ListedFile => ({ path, raw: path, add: 1, del: 0, binary: false, status: "M", ...extra });
const listing = (files: ListedFile[], extra: object = {}) => ({ type: "changes", branch: "main", upstream: null, ahead: 0, behind: 0, files, more: 0, ...extra });
const diff = (text = "@@ -1 +1 @@\n+x\n", extra: object = {}) => ({ type: "diff", text, clipped: false, binary: false, ...extra });
const busy = () => new Refusal("busy", "Busy");

interface Asked {
  cmd: RequestBody;
  resolve: (frame: unknown) => void;
  reject: (error: unknown) => void;
}
const pathOf = (a: Asked): string => (a.cmd as { path: string }).path;

function rig(o: { file?: string } = {}) {
  const clock = new FakeClock();
  const asked: Asked[] = [];
  const send = stubSend((cmd: RequestBody) => new Promise<unknown>((resolve, reject) => asked.push({ cmd, resolve, reject })));
  const loader = new ChangesLoader({ session: "s", file: o.file ?? "", send, schedule: clock.schedule });
  const notified = jest.fn();
  loader.subscribe(notified);
  const listings = () => asked.filter((a) => a.cmd.type === "changes");
  const diffs = () => asked.filter((a) => a.cmd.type === "diff");
  /** The newest listing request is answered with `files`. */
  const list = async (files: ListedFile[], extra: object = {}) => {
    listings().at(-1)?.resolve(listing(files, extra));
    await settle();
  };
  return { clock, asked, loader, notified, listings, diffs, list, view: () => loader.snapshot() };
}

describe("the listing", () => {
  it("is asked for when the link becomes ready, and not before", () => {
    const r = rig();
    expect(r.asked).toHaveLength(0);
    r.loader.online(false);
    expect(r.asked).toHaveLength(0);
    expect(r.view().listing).toEqual({ state: "loading", frame: null, pulling: false, failed: null });
    r.loader.online(true);
    expect(r.asked.map((a) => a.cmd)).toEqual([{ type: "changes", session: "s" }]);
  });

  it("comes in with its branch, and the view says so once", async () => {
    const r = rig();
    r.loader.online(true);
    r.notified.mockClear();
    await r.list([file("a")], { branch: "feat/x" });
    expect(r.view().listing).toMatchObject({ state: "ready", pulling: false, failed: null, frame: { files: [{ path: "a" }] } });
    expect(r.view().branch).toBe("feat/x");
    expect(r.notified).toHaveBeenCalledTimes(1);
    r.loader.load(false);
    await r.list([], { branch: null });
    expect(r.view().branch).toBeNull();
  });

  it("drops an answer to an older listing", async () => {
    const r = rig();
    r.loader.online(true);
    r.loader.load(true);
    r.asked[0]?.resolve({ type: "changes", files: [file("old")], more: 0 });
    await settle();
    expect(r.view().listing.state).toBe("loading");
  });

  it("drops a refusal of an older listing", async () => {
    const r = rig();
    r.loader.online(true);
    r.loader.load(true);
    r.listings()[0]?.reject(new Refusal("busy", "Superseded; ask again"));
    await settle();
    expect(r.view().listing.failed).toBeNull();
    await r.list([file("new")]);
    expect(r.view().listing.frame?.files.map((f) => f.path)).toEqual(["new"]);
  });

  it("a pull spins only over a listing already in, and ends with the answer", async () => {
    const r = rig();
    r.loader.online(true);
    r.loader.load(true);
    expect(r.view().listing.pulling).toBe(false); // nothing is listed yet
    await r.list([file("a")]);
    r.loader.load(true);
    expect(r.view().listing.pulling).toBe(true);
    expect(r.view().listing.frame?.files).toHaveLength(1); // the last one shows meanwhile
    await r.list([file("a")]);
    expect(r.view().listing.pulling).toBe(false);
  });

  it("a refused listing keeps the last one, with the hub's words, until the next load", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list([file("a")]);
    r.loader.load(true);
    r.listings().at(-1)?.reject(new Refusal("busy", "Git is busy; try again"));
    await settle();
    expect(r.view().listing).toMatchObject({ state: "ready", pulling: false, failed: { text: "Git is busy; try again" } });
    expect(r.view().listing.frame?.files).toHaveLength(1);
    r.loader.load(false);
    expect(r.view().listing.failed).toBeNull();
  });

  it("a folder that is not a repository is its own state, not a failure; the words under another code are", async () => {
    const r = rig();
    r.loader.online(true);
    r.listings()[0]?.reject(new Refusal("unavailable", NOT_A_REPOSITORY));
    await settle();
    expect(r.view().listing).toEqual({ state: "norepo", frame: null, pulling: false, failed: null });
    r.loader.load(false);
    r.listings()[1]?.reject(new Refusal("invalid", NOT_A_REPOSITORY));
    await settle();
    expect(r.view().listing).toMatchObject({ state: "norepo", failed: { text: NOT_A_REPOSITORY } });
  });
});

describe("the diff queue", () => {
  it("asks for at most two diffs at once, in the order the files were opened", async () => {
    const r = rig();
    r.loader.online(true);
    r.asked[0]?.resolve({ type: "changes", files: ["a", "b", "c"].map((p) => file(p)), more: 0 });
    await settle();
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    expect(r.diffs().map(pathOf)).toEqual(["a", "b"]);
    r.diffs()[0]?.resolve({ type: "diff", text: "", clipped: false, binary: false });
    await settle();
    expect(r.diffs()).toHaveLength(3);
  });

  it("a diff that fails frees its place too", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c"].map((p) => file(p)));
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    r.diffs()[1]?.reject(new Refusal("unavailable", "fatal"));
    await settle();
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "c"]);
    expect(r.view().diffs.get("b")).toEqual({ state: "failed", text: "fatal" });
  });

  it("asks each diff by the session and the hub's own path, and keeps its rows, made once", async () => {
    const rows = jest.spyOn(changesWords, "diffRows");
    const r = rig();
    r.loader.online(true);
    await r.list([file("a​.ts", { path: "a.ts", add: 2, del: 3, status: "A" })]);
    r.loader.toggle("a​.ts");
    expect(r.diffs().map((a) => a.cmd)).toEqual([{ type: "diff", session: "s", path: "a​.ts" }]);
    expect(r.view().diffs.get("a​.ts")).toEqual({ state: "loading" });
    r.diffs()[0]?.resolve(diff("@@ -1 +1 @@\n+x\n", { clipped: true }));
    await settle();
    expect(r.view().diffs.get("a​.ts")).toMatchObject({
      state: "ready",
      of: { add: 2, del: 3, status: "A" },
      rows: [{ kind: "line", line: { kind: "hunk" } }, { kind: "line", line: { kind: "add", code: "x" } }],
      clipped: true,
      truncated: false,
      binary: false,
    });
    expect(rows).toHaveBeenCalledTimes(1);
    // Closing and opening again draws the rows it kept: nothing is asked or made again.
    r.loader.toggle("a​.ts");
    r.loader.toggle("a​.ts");
    expect(r.diffs()).toHaveLength(1);
    expect(rows).toHaveBeenCalledTimes(1);
    rows.mockRestore();
  });

  it("asks again for a diff the Mac was too busy for, three times, then shows its words", async () => {
    const r = rig();
    r.loader.online(true);
    r.asked[0]?.resolve({ type: "changes", files: [file("a")], more: 0 });
    await settle();
    r.loader.toggle("a");
    for (let i = 0; i < 4; i++) {
      r.diffs()[i]?.reject(new Refusal("busy", "Busy"));
      await settle();
      r.clock.advance(500);
    }
    expect(r.diffs()).toHaveLength(4);
    expect(r.loader.snapshot().diffs.get("a")).toEqual({ state: "failed", text: "Busy" });
  });

  it("waits the pause before asking again, showing the diff as loading", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list([file("a")]);
    r.loader.toggle("a");
    r.diffs()[0]?.reject(busy());
    await settle();
    expect(r.clock.delays).toEqual([BUSY_RETRY_MS]);
    expect(r.view().diffs.get("a")).toEqual({ state: "loading" });
    r.clock.advance(BUSY_RETRY_MS - 1);
    expect(r.diffs()).toHaveLength(1);
    r.clock.advance(1);
    expect(r.diffs()).toHaveLength(2);
    expect(r.clock.pending).toBe(0);
  });

  it("a busy diff asked again goes before the ones waiting", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c", "d"].map((p) => file(p)));
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    r.diffs()[0]?.reject(busy()); // a's place goes to c
    await settle();
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "c"]);
    r.loader.toggle("d"); // waits: b and c are out
    r.clock.advance(BUSY_RETRY_MS); // a waits too, ahead of d
    expect(r.diffs()).toHaveLength(3);
    r.diffs()[1]?.resolve(diff());
    await settle();
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "c", "a"]);
    r.diffs()[2]?.resolve(diff());
    await settle();
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "c", "a", "d"]);
  });

  it("a file closed while its diff waits or is out still gets it, kept for the next opening", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c"].map((p) => file(p)));
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    r.loader.toggle("a"); // out
    r.loader.toggle("c"); // waiting
    expect(r.view().expanded).toEqual(new Set(["b"]));
    r.diffs()[0]?.resolve(diff());
    await settle();
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "c"]);
    r.diffs()[2]?.resolve(diff());
    await settle();
    expect(r.view().diffs.get("a")?.state).toBe("ready");
    expect(r.view().diffs.get("c")?.state).toBe("ready");
    r.loader.toggle("a");
    r.loader.toggle("c");
    expect(r.diffs()).toHaveLength(3);
  });

  it("a file opened again while its diff is out asks nothing more", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list([file("a")]);
    r.loader.toggle("a");
    r.loader.toggle("a");
    r.loader.toggle("a");
    expect(r.diffs()).toHaveLength(1);
    expect(r.view().diffs.get("a")).toEqual({ state: "loading" });
  });

  it("a failed diff is forgotten when its file closes, and asked for again when it opens", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list([file("a")]);
    r.loader.toggle("a");
    r.diffs()[0]?.reject(new Refusal("unavailable", "fatal"));
    await settle();
    expect(r.view().diffs.get("a")).toEqual({ state: "failed", text: "fatal" });
    r.loader.toggle("a");
    expect(r.view().diffs.has("a")).toBe(false);
    r.loader.toggle("a");
    expect(r.diffs()).toHaveLength(2);
    expect(r.view().diffs.get("a")).toEqual({ state: "loading" });
  });

  it("a file whose diff failed while it was closed, opened with no fresh listing, waits for the next one", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list([file("a")]);
    r.loader.toggle("a");
    r.loader.toggle("a");
    r.diffs()[0]?.reject(new Refusal("unavailable", "fatal"));
    await settle();
    expect(r.view().diffs.get("a")?.state).toBe("failed");
    r.loader.load(true); // out: no listing is fresh
    r.loader.toggle("a");
    expect(r.view().diffs.has("a")).toBe(false);
    expect(r.diffs()).toHaveLength(1);
    await r.list([file("a")]);
    expect(r.diffs()).toHaveLength(2);
  });

  it("a file opened before the listing is in waits for it", async () => {
    const r = rig();
    r.loader.online(true);
    r.loader.toggle("a");
    expect(r.view().expanded.has("a")).toBe(true);
    expect(r.diffs()).toHaveLength(0);
    await r.list([file("a")]);
    expect(r.diffs().map(pathOf)).toEqual(["a"]);
  });

  it("a diff that answers a request from before the newest listing is dropped, but frees its place", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b"].map((p) => file(p)));
    r.loader.toggle("a");
    r.loader.toggle("b");
    r.loader.load(false);
    await r.list(["a", "b"].map((p) => file(p)));
    expect(r.diffs()).toHaveLength(2); // both places are still taken on the Mac
    r.diffs()[0]?.resolve(diff("@@ -1 +1 @@\n+stale\n"));
    await settle();
    expect(r.view().diffs.get("a")).toEqual({ state: "loading" });
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "a"]);
  });
});

describe("a new listing", () => {
  /** A listing of a and b, both open with their diffs in. */
  async function bothIn() {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b"].map((p) => file(p)));
    r.loader.toggle("a");
    r.loader.toggle("b");
    r.diffs()[0]?.resolve(diff());
    r.diffs()[1]?.resolve(diff());
    await settle();
    return r;
  }

  it("not a pull: keeps an open file's diff on show while it is asked for again", async () => {
    const r = await bothIn();
    const kept = r.view().diffs.get("a");
    r.loader.load(false);
    expect(r.view().diffs.get("a")).toBe(kept);
    await r.list(["a", "b"].map((p) => file(p)));
    expect(r.view().diffs.get("a")).toBe(kept);
    expect(r.diffs().slice(2).map(pathOf)).toEqual(["a", "b"]);
  });

  it("not a pull: forgets a closed file's diff, and one still loading or failed", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c"].map((p) => file(p)));
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    r.diffs()[0]?.resolve(diff());
    r.diffs()[1]?.reject(new Refusal("unavailable", "fatal"));
    await settle();
    r.loader.toggle("a"); // closed, diff in
    expect([...r.view().diffs.keys()].sort()).toEqual(["a", "b", "c"]);
    r.loader.load(false);
    expect(r.view().diffs.size).toBe(0);
  });

  it("drops a kept diff whose file's lines or status changed, and asks again", async () => {
    const r = await bothIn();
    r.loader.load(false);
    await r.list([file("a", { add: 9 }), file("b", { status: "R" })]);
    expect(r.view().diffs.get("a")).toEqual({ state: "loading" });
    expect(r.view().diffs.get("b")).toEqual({ state: "loading" });
    expect(r.diffs().slice(2).map(pathOf)).toEqual(["a", "b"]);
  });

  it("closes a file it no longer has, with its diff", async () => {
    const r = await bothIn();
    r.loader.load(false);
    await r.list([file("b")]);
    expect(r.view().expanded).toEqual(new Set(["b"]));
    expect([...r.view().diffs.keys()]).toEqual(["b"]);
    expect(r.diffs().slice(2).map(pathOf)).toEqual(["b"]);
  });

  it("a pull forgets every diff, and asks for the open files' once the listing is in", async () => {
    const r = await bothIn();
    r.loader.load(true);
    expect(r.view().diffs.size).toBe(0);
    expect(r.diffs()).toHaveLength(2);
    await r.list(["a", "b"].map((p) => file(p)));
    expect(r.view().diffs.get("a")).toEqual({ state: "loading" });
    expect(r.diffs().slice(2).map(pathOf)).toEqual(["a", "b"]);
  });
});

describe("the link", () => {
  it("dropping mid-load sends nothing more, a busy one's retry included; back, it lists before any diff", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c"].map((p) => file(p)));
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    r.diffs()[0]?.reject(busy());
    await settle();
    expect(r.diffs()).toHaveLength(3); // c took a's place; a's retry waits
    r.loader.online(false);
    expect(r.clock.pending).toBe(0);
    r.diffs()[1]?.resolve(diff()); // b, out before the drop, still lands
    await settle();
    expect(r.view().diffs.get("b")?.state).toBe("ready");
    r.clock.advance(10_000);
    expect(r.diffs()).toHaveLength(3);
    // Closed and opened again offline: nothing goes, and a is now the last opened.
    r.loader.toggle("a");
    r.loader.toggle("a");
    expect(r.diffs()).toHaveLength(3);

    r.loader.online(true);
    expect(r.listings()).toHaveLength(2);
    expect(r.diffs()).toHaveLength(3);
    expect(r.view().diffs.has("c")).toBe(false); // the load forgot it while it was loading
    r.diffs()[2]?.resolve(diff()); // c, from before the new listing: dropped, its place freed
    await settle();
    expect(r.view().diffs.has("c")).toBe(false);
    await r.list(["a", "b", "c"].map((p) => file(p)));
    expect(r.diffs().slice(3).map(pathOf)).toEqual(["b", "c"]);
    r.diffs()[3]?.resolve(diff());
    await settle();
    expect(r.diffs().slice(3).map(pathOf)).toEqual(["b", "c", "a"]);
  });
});

describe("the route's file", () => {
  it("opens the file it names once the first listing has it, and asks for its diff", async () => {
    const r = rig({ file: "/Users/me/octet/src/app.ts" });
    r.loader.online(true);
    expect(r.view().expanded.size).toBe(0);
    await r.list([file("README.md"), file("src/app.ts")]);
    expect(r.view().expanded).toEqual(new Set(["src/app.ts"]));
    expect(r.diffs().map(pathOf)).toEqual(["src/app.ts"]);
    // Closed, it stays closed through the next listing.
    r.loader.toggle("src/app.ts");
    r.loader.load(false);
    await r.list([file("README.md"), file("src/app.ts")]);
    expect(r.view().expanded.size).toBe(0);
  });

  it("is looked for in the first listing only", async () => {
    const r = rig({ file: "src/app.ts" });
    r.loader.online(true);
    await r.list([file("README.md")]);
    r.loader.load(false);
    await r.list([file("README.md"), file("src/app.ts")]);
    expect(r.view().expanded.size).toBe(0);
    expect(r.diffs()).toHaveLength(0);
  });

  it("a failed listing is not the first", async () => {
    const r = rig({ file: "src/app.ts" });
    r.loader.online(true);
    r.listings()[0]?.reject(new Refusal("busy", "Busy"));
    await settle();
    r.loader.load(false);
    await r.list([file("src/app.ts")]);
    expect(r.view().expanded).toEqual(new Set(["src/app.ts"]));
  });
});

describe("stop", () => {
  it("leaves no timer, changes nothing, says nothing, and ignores late answers", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c"].map((p) => file(p)));
    for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
    r.diffs()[0]?.reject(busy());
    await settle();
    r.loader.load(false); // a listing out
    const before = r.view();
    const sent = r.asked.length;
    r.notified.mockClear();
    r.loader.stop();
    expect(r.clock.pending).toBe(0);
    r.listings().at(-1)?.resolve(listing([file("a")]));
    r.diffs()[1]?.resolve(diff());
    r.diffs()[2]?.reject(new Refusal("lost", LOST));
    await settle();
    r.clock.advance(10_000);
    r.loader.load(true);
    r.loader.toggle("a");
    expect(r.asked).toHaveLength(sent);
    expect(r.view()).toBe(before);
    expect(r.notified).not.toHaveBeenCalled();
  });

  it("by itself: cancels a busy one's pause and drops the diffs still out, whatever they bring", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b", "c", "d"].map((p) => file(p)));
    for (const raw of ["a", "b", "c", "d"]) r.loader.toggle(raw);
    r.diffs()[0]?.reject(busy()); // a's place goes to c; d waits
    await settle();
    expect(r.diffs().map(pathOf)).toEqual(["a", "b", "c"]);
    expect(r.clock.pending).toBe(1);
    const before = r.view();
    const sent = r.asked.length;
    r.notified.mockClear();
    r.loader.stop(); // no load first: the listing the diffs were asked under is still the newest
    expect(r.clock.pending).toBe(0);
    r.diffs()[1]?.resolve(diff()); // b
    r.diffs()[2]?.reject(busy()); // c: would pause and ask again
    await settle();
    expect(r.clock.pending).toBe(0);
    r.clock.advance(10_000);
    expect(r.asked).toHaveLength(sent);
    expect(r.view()).toBe(before);
    expect(r.notified).not.toHaveBeenCalled();
  });

  it("the link reported again after a stop starts it again, as React's strict mode does", async () => {
    const r = rig();
    r.loader.online(true);
    r.loader.stop();
    r.loader.online(true);
    expect(r.listings()).toHaveLength(2);
    r.listings()[0]?.resolve(listing([file("old")]));
    await settle();
    expect(r.view().listing.state).toBe("loading");
    await r.list([file("new")]);
    expect(r.view().listing.frame?.files.map((f) => f.path)).toEqual(["new"]);
  });
});

describe("the snapshot", () => {
  it("is the same object until something changes, and a new one when it does", async () => {
    const r = rig();
    const first = r.view();
    expect(r.view()).toBe(first);
    r.loader.online(true); // nothing to clear: the same view
    expect(r.view()).toBe(first);
    expect(r.notified).not.toHaveBeenCalled();
    await r.list([file("a")]);
    expect(r.view()).not.toBe(first);
    expect(r.notified).toHaveBeenCalledTimes(1);
  });

  it("keeps the open files and the diffs as they are when a change does not touch them", async () => {
    const r = rig();
    r.loader.online(true);
    await r.list(["a", "b"].map((p) => file(p)));
    r.loader.toggle("a");
    const { expanded } = r.view();
    r.diffs()[0]?.resolve(diff());
    await settle();
    expect(r.view().expanded).toBe(expanded);
    const { diffs } = r.view();
    r.loader.load(false); // the open file's diff is in: kept
    expect(r.view().diffs).toBe(diffs);
    expect(r.view().expanded).toBe(expanded);
    await r.list(["a", "b"].map((p) => file(p)));
    expect(r.view().expanded).toBe(expanded); // the same files open
    r.loader.load(true);
    const pulled = r.view();
    r.listings().at(-1)?.reject(new Refusal("busy", "Busy"));
    await settle();
    expect(r.view().diffs).toBe(pulled.diffs);
    expect(r.view().expanded).toBe(expanded);
  });

  it("says each change once, however much it changed", async () => {
    const r = rig({ file: "a" });
    r.loader.online(true);
    r.notified.mockClear();
    await r.list(["a", "b"].map((p) => file(p))); // listing, open file, its diff loading
    expect(r.notified).toHaveBeenCalledTimes(1);
    r.notified.mockClear();
    r.loader.toggle("b");
    expect(r.notified).toHaveBeenCalledTimes(1);
  });
});

describe("useChangesLoader", () => {
  function hookRig() {
    const asked: Asked[] = [];
    const send = stubSend((cmd: RequestBody) => new Promise<unknown>((resolve, reject) => asked.push({ cmd, resolve, reject })));
    const stop = jest.spyOn(ChangesLoader.prototype, "stop");
    return { asked, send, stop, listings: () => asked.filter((a) => a.cmd.type === "changes") };
  }
  afterEach(() => jest.restoreAllMocks());

  it("makes one loader per session and file, lists when ready, and stops it on unmount", async () => {
    const h = hookRig();
    type P = { session: string; ready: boolean };
    const shown = await renderHook(({ session, ready }: P) => useChangesLoader(session, "", h.send, ready), { initialProps: { session: "s", ready: false } });
    const first = shown.result.current.loader;
    expect(h.asked).toHaveLength(0);
    await shown.rerender({ session: "s", ready: true });
    expect(shown.result.current.loader).toBe(first);
    expect(h.listings().map((a) => a.cmd)).toEqual([{ type: "changes", session: "s" }]);
    await act(async () => {
      h.listings()[0]?.resolve(listing([file("a")]));
      await settle();
    });
    expect(shown.result.current.view.listing.state).toBe("ready");

    await shown.rerender({ session: "t", ready: true });
    expect(shown.result.current.loader).not.toBe(first);
    expect(h.stop).toHaveBeenCalledTimes(1);
    expect(h.listings().at(-1)?.cmd).toEqual({ type: "changes", session: "t" });
    expect(shown.result.current.view.listing.state).toBe("loading");

    await shown.unmount();
    expect(h.stop).toHaveBeenCalledTimes(2);
  });

  it("is safe under strict mode's double effect run: the listing it draws is the newest", async () => {
    const h = hookRig();
    // `<StrictMode>` as the root element: under RNTL's `wrapper` option (which `renderHook` uses)
    // this renderer runs the effects only once.
    const shown: { current: ReturnType<typeof useChangesLoader> | null } = { current: null };
    function Probe() {
      shown.current = useChangesLoader("s", "", h.send, true);
      return null;
    }
    await render(createElement(StrictMode, null, createElement(Probe)));
    const current = () => {
      if (shown.current === null) throw new Error("not rendered");
      return shown.current;
    };
    // Strict mode ran the effects twice: online, stop, online again, on the one loader.
    expect(h.stop).toHaveBeenCalledTimes(1);
    expect(h.stop.mock.contexts[0]).toBe(current().loader);
    expect(h.listings()).toHaveLength(2);
    await act(async () => {
      h.listings()[0]?.resolve(listing([file("f0")]));
      await settle();
    });
    expect(current().view.listing.state).toBe("loading"); // the first listing, before the stop
    await act(async () => {
      h.listings()[1]?.resolve(listing([file("f1")]));
      await settle();
    });
    expect(current().view.listing.frame?.files.map((f) => f.path)).toEqual(["f1"]);
    await act(async () => {
      current().loader.toggle("f1");
    });
    expect(h.asked.filter((a) => a.cmd.type === "diff")).toHaveLength(1);
  });

  it("a new route file makes a new loader and stops the old one", async () => {
    const h = hookRig();
    const shown = await renderHook(({ file: routed }: { file: string }) => useChangesLoader("s", routed, h.send, true), { initialProps: { file: "a" } });
    const first = shown.result.current.loader;
    await shown.rerender({ file: "b" });
    expect(shown.result.current.loader).not.toBe(first);
    expect(h.stop).toHaveBeenCalledTimes(1);
    expect(h.stop.mock.contexts[0]).toBe(first);
    expect(h.listings()).toHaveLength(2);
    await act(async () => {
      h.listings()[1]?.resolve(listing([file("a"), file("b")]));
      await settle();
    });
    expect(shown.result.current.view.expanded).toEqual(new Set(["b"]));
  });

  it("the same session, file and send keep the same loader and its view through a render", async () => {
    const h = hookRig();
    const shown = await renderHook(({ session }: { session: string }) => useChangesLoader(session, "", h.send, true), { initialProps: { session: "s" } });
    const first = shown.result.current.loader;
    await act(async () => {
      h.listings()[0]?.resolve(listing([file("a")]));
      await settle();
    });
    const view = shown.result.current.view;
    expect(view.listing.state).toBe("ready");
    await shown.rerender({ session: "s" }); // new props, the same values
    expect(shown.result.current.loader).toBe(first);
    expect(shown.result.current.view).toBe(view);
    expect(h.stop).not.toHaveBeenCalled();
    expect(h.listings()).toHaveLength(1);
  });
});
