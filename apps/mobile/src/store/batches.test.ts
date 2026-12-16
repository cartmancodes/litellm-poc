import type { BatchItem } from "../client/HubClient";
import { info } from "../testing/builders";
import { M, keyed } from "../testing/keys";
import { reduceBatches } from "./batches";
import { createOctetStore } from "./core";

describe("reduceBatches", () => {
  it("gives no patch for a batch that changes nothing", () => {
    const st = createOctetStore().getState();
    expect(reduceBatches(st, [{ mac: M, frames: [] }])).toEqual({ patch: null, ended: [[]] });
  });

  it("gives no patch, and nothing ended, for no batches", () => {
    const st = createOctetStore().getState();
    expect(reduceBatches(st, [])).toEqual({ patch: null, ended: [] });
  });

  it("patches only what a list changed", () => {
    const st = createOctetStore().getState();
    const { patch } = reduceBatches(st, [{ mac: M, frames: keyed([{ v: 1, type: "sessions", sessions: [info("a")] }] as BatchItem[]) }]);
    expect(Object.keys(patch ?? {}).sort()).toEqual(["listed", "sessions", "slices"]);
  });

  it("changes nothing of the state it is given", () => {
    const store = createOctetStore();
    const before = store.getState();
    reduceBatches(before, [{ mac: M, frames: keyed([{ v: 1, type: "sessions", sessions: [info("a")] }] as BatchItem[]) }]);
    expect(store.getState()).toBe(before);
    expect(before.slices.size).toBe(0);
    expect(before.listed.size).toBe(0);
  });
});
