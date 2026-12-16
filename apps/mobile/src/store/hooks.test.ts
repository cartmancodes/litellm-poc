// The store's hooks (hooks.ts): what each selects, and when a screen that reads it draws again.
import { act, renderHook } from "@testing-library/react-native";

import { type ToPhone } from "../protocol";
import type { BatchItem } from "../client/HubClient";
import { bindHooks, createOctetStore, type OctetStore } from ".";
import { M, applyFor, k, keyed } from "../testing/keys";
import { info } from "../testing/builders";
import { sessions, journalEvent, text, user, subscribedFrom, stateFrame, catalogFrame, resetSeqs } from "../testing/storeRig";

let store: OctetStore;
/** Mac M's frames, applied as its feed applies them. */
const applyM = (frames: readonly BatchItem[]): string[] => applyFor(store, M, keyed(frames));

beforeEach(() => {
  resetSeqs();
  store = createOctetStore();
});
const view = (id: string) => {
  const v = store.getState().bySession.get(k(id));
  if (!v) throw new Error(`no view for ${id}`);
  return v;
};

describe("a fresh replay keeps the previous transcript on screen", () => {
  it("until the replay's first page commits, across batches", async () => {
    const hooks = bindHooks(store);
    applyM([user("a", "old"), text("a", "reply")]);
    const before = view("a").transcript.entries;
    const shown = await renderHook(() => hooks.useEntries(k("a")));
    expect(shown.result.current).toBe(before);
    await act(() => {
      applyM([subscribedFrom("a", "start")]);
    });
    expect(view("a").replaying).toBe(true);
    expect(view("a").transcript.entries).toEqual([]);
    expect(shown.result.current).toBe(before); // no empty flash
    await act(() => {
      applyM([user("a", "new")]);
    });
    expect(view("a").replaying).toBe(false);
    expect(view("a").held).toBeNull();
    expect(shown.result.current).toMatchObject([{ kind: "user", text: "new" }]);
  });

  it("holds what the batch had before the reset, stale live records included", () => {
    applyM([user("a", "old")]);
    applyM([text("a", "late"), subscribedFrom("a", "start")]);
    expect(view("a").held).toMatchObject([{ text: "old" }, { text: "late" }]);
  });

  it("holds nothing when the reset and the first page come in one batch", () => {
    applyM([user("a", "old")]);
    applyM([subscribedFrom("a", "start"), user("a", "new")]);
    expect(view("a").replaying).toBe(false);
    expect(view("a").held).toBeNull();
    expect(view("a").transcript.entries).toMatchObject([{ text: "new" }]);
  });

  it("an empty replay ends the hold when the client says the replay is over", async () => {
    const hooks = bindHooks(store);
    applyM([user("a", "old")]);
    const shown = await renderHook(() => hooks.useEntries(k("a")));
    await act(() => {
      applyM([subscribedFrom("a", "start")]);
    });
    expect(shown.result.current).toMatchObject([{ text: "old" }]);
    await act(() => {
      applyM([{ type: "replayed", session: "a" }]);
    });
    expect(view("a").replaying).toBe(false);
    expect(view("a").held).toBeNull();
    expect(shown.result.current).toEqual([]);
  });

  it("a replayed mark for a session the store holds nothing of makes no view", () => {
    applyM([{ type: "replayed", session: "nobody" }]);
    expect(store.getState().bySession.has(k("nobody"))).toBe(false);
  });

  it("each reset moves the view's epoch on", () => {
    applyM([user("a", "old")]);
    const before = view("a").epoch;
    applyM([subscribedFrom("a", "start"), user("a", "new")]);
    expect(view("a").epoch).toBe(before + 1);
    applyM([user("a", "more")]);
    expect(view("a").epoch).toBe(before + 1);
  });

  it("a second reset during a replay keeps the transcript first held", () => {
    applyM([user("a", "old")]);
    applyM([subscribedFrom("a", "start")]);
    applyM([subscribedFrom("a", "start")]);
    expect(view("a").held).toMatchObject([{ text: "old" }]);
  });
});

describe("listed", () => {
  it("is false until a sessions frame is applied, even an empty one, and false again after reset", () => {
    expect(store.getState().listed.has(M)).toBe(false);
    applyM([user("a", "x")]);
    expect(store.getState().listed.has(M)).toBe(false);
    applyM([sessions()]);
    expect(store.getState().listed.has(M)).toBe(true);
    store.getState().reset();
    expect(store.getState().listed.has(M)).toBe(false);
  });

  it("has its own hook", async () => {
    const hooks = bindHooks(store);
    const listed = await renderHook(() => hooks.useListed());
    expect(listed.result.current).toBe(false);
    await act(() => {
      applyM([sessions(info("a"))]);
    });
    expect(listed.result.current).toBe(true);
  });
});

describe("state and catalog", () => {
  it("are stored per session", () => {
    applyM([stateFrame("a", { now: "Reading", queue: ["next"], queued: 1 }), stateFrame("b", { now: "Idle" }), catalogFrame("a")]);
    expect(view("a").state?.now).toBe("Reading");
    expect(view("a").state?.queue).toEqual(["next"]);
    expect(view("b").state?.now).toBe("Idle");
    expect(view("a").catalog?.modes).toEqual(["ask"]);
    expect(view("b").catalog).toBeNull();
  });

  it("useCatalogs gives the live sessions' catalogs, the same array until one changes", async () => {
    const hooks = bindHooks(store);
    const h = await renderHook(() => hooks.useCatalogs());
    expect(h.result.current).toEqual([]);
    await act(async () => applyM([sessions(info("a"), info("b")), catalogFrame("a")]));
    const first = h.result.current;
    expect(first.map((c) => c.modes)).toEqual([["ask"]]);
    await act(async () => applyM([stateFrame("b", { now: "Reading" })])); // not a catalog
    expect(h.result.current).toBe(first);
    // A session that left the list takes its catalog with it.
    await act(async () => applyM([sessions(info("b"))]));
    expect(h.result.current).toEqual([]);
  });

  it("take the state's approvals as the pending ones", () => {
    applyM([stateFrame("a", { approvals: [{ id: 3, summary: { action: "Edit", files: ["a.rs"], scope: "once" } }] })]);
    expect(view("a").approvals.map((a) => a.id)).toEqual([3]);
    applyM([journalEvent("a", { type: "approval_closed", data: 3 })]);
    expect(view("a").approvals).toEqual([]);
  });

  it("an identical state frame changes nothing", () => {
    applyM([stateFrame("a", { now: "x" })]);
    const before = store.getState();
    applyM([stateFrame("a", { now: "x" })]);
    expect(store.getState()).toBe(before);
  });
});

describe("selectors", () => {
  it("re-render only the session that changed", async () => {
    const hooks = bindHooks(store);
    applyM([sessions(info("a"), info("b")), user("a", "x"), user("b", "y")]);
    let rendersA = 0;
    let rendersB = 0;
    const a = await renderHook(() => {
      rendersA++;
      return hooks.useEntries(k("a"));
    });
    const b = await renderHook(() => {
      rendersB++;
      return hooks.useEntries(k("b"));
    });
    const [baseA, baseB] = [rendersA, rendersB];
    await act(() => {
      applyM([text("a", "hello")]);
    });
    expect(rendersA).toBeGreaterThan(baseA);
    expect(rendersB).toBe(baseB);
    expect(a.result.current).toHaveLength(2);
    expect(b.result.current).toHaveLength(1);
  });

  it("useSessions ignores a frame that changed nothing, and an event stream", async () => {
    const hooks = bindHooks(store);
    applyM([sessions(info("a"))]);
    let renders = 0;
    await renderHook(() => {
      renders++;
      return hooks.useSessions();
    });
    const base = renders;
    await act(() => {
      applyM([sessions(info("a")), text("a", "streaming")]);
    });
    expect(renders).toBe(base);
    await act(() => {
      applyM([sessions(info("a", { phase: "running" }))]);
    });
    expect(renders).toBeGreaterThan(base);
  });

  it("useApprovals and useLinkState select their parts", async () => {
    const hooks = bindHooks(store);
    applyM([stateFrame("a", { approvals: [{ id: 1, summary: { action: "x", files: [], scope: "s" } }] })]);
    const approvals = await renderHook(() => hooks.useApprovals(k("a")));
    const hub = await renderHook(() => hooks.useLinkState(M));
    expect(approvals.result.current.map((x) => x.id)).toEqual([1]);
    expect(hub.result.current).toBe("offline");
    await act(() => {
      store.getState().setHub(M, "ready");
    });
    expect(hub.result.current).toBe("ready");
  });
});

describe("what the Usage screen reads", () => {
  const apply = (...frames: ToPhone[]) => act(async () => void applyM(frames));

  it("useTurns counts the finished records and starts over at a replay from the start", async () => {
    const hooks = bindHooks(store);
    const turns = await renderHook(() => hooks.useTurns(k("a")));
    expect(turns.result.current).toBe(0);
    await apply(sessions(info("a")), subscribedFrom("a", "start"), journalEvent("a", { type: "finished", data: "completed" }), journalEvent("a", { type: "finished", data: "failed" }));
    expect(turns.result.current).toBe(2);
    await apply(subscribedFrom("a", "start"), journalEvent("a", { type: "finished", data: "completed" }));
    expect(turns.result.current).toBe(1);
  });

  it("useSessionUsage is the view's latest text, else the row's, else null", async () => {
    const hooks = bindHooks(store);
    const usage = await renderHook(() => hooks.useSessionUsage(k("a")));
    expect(usage.result.current).toBeNull();
    await apply(sessions(info("a", { usage: "row usage" })));
    expect(usage.result.current).toBe("row usage");
    await apply(subscribedFrom("a", "start"), journalEvent("a", { type: "usage", data: "view usage" }));
    expect(usage.result.current).toBe("view usage");
    await apply(sessions(info("a", { usage: null })), journalEvent("a", { type: "usage", data: "" }));
    expect(usage.result.current).toBeNull();
  });

  it("useJournals lists the journals, newest last, and is the same array until they change", async () => {
    const hooks = bindHooks(store);
    const journals = await renderHook(() => hooks.useJournals(k("a")));
    expect(journals.result.current).toEqual([]);
    await apply(sessions(info("a")), { v: 1, type: "subscribed", session: "a", from: "start", journals: ["old.jsonl", "j1"] });
    expect(journals.result.current).toEqual(["old.jsonl", "j1"]);
    const same = journals.result.current;
    await apply(text("a", "hi"));
    expect(journals.result.current).toBe(same);
  });

  it("useUsageRows is the listed sessions that report usage", async () => {
    const hooks = bindHooks(store);
    const rows = await renderHook(() => hooks.useUsageRows());
    await apply(sessions(info("a", { usage: "5h 12%" }), info("b"), info("c", { usage: "" }), info("d", { usage: "week 3%" })));
    expect(rows.result.current.map((r) => r.id)).toEqual([k("a"), k("d")]);
    const before = rows.result.current;
    await apply(sessions(info("a", { usage: "5h 12%" }), info("b", { phase: "running" }), info("c", { usage: "" }), info("d", { usage: "week 3%" })));
    expect(rows.result.current).toBe(before);
  });
});
