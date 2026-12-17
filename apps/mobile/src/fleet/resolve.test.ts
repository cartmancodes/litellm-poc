// Link resolution: which session an approve link (the Island's Allow) opens, from the pairings and
// what the store holds, with no Fleet.
import type { BatchItem } from "../client/HubClient";
import { createOctetStore } from "../store";
import { gist, waiting } from "../testing/builders";
import { channelOf } from "../testing/fakes";
import { M, applyM, k } from "../testing/keys";
import { approveNow } from "./resolve";

/** A session id as a hub makes them: an approve link with any other names none. */
const S1 = "101-1790000000";
const pairings = [{ id: M, channel: channelOf("mac") }];
const link = { channel: channelOf("mac"), raw: S1, approval: 7 };

describe("approveNow", () => {
  it("is undefined until that Mac has listed since its link was ready", () => {
    expect(approveNow(pairings, createOctetStore().getState(), link)).toBeUndefined();
  });

  it("names the session only while the link's approval is its front one", () => {
    const store = createOctetStore();
    store.getState().setHub(M, "ready");
    applyM(store, [{ v: 1, type: "sessions", sessions: [waiting(S1, gist(7))] }] as BatchItem[]);
    expect(approveNow(pairings, store.getState(), link)).toBe(k(S1));
    expect(approveNow(pairings, store.getState(), { ...link, approval: 8 })).toBeNull();
    expect(approveNow(pairings, store.getState(), { ...link, channel: "ab".repeat(32) })).toBeNull();
  });
});
