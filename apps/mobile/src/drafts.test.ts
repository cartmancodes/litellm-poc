// Drafts on this phone (drafts.ts): kept a moment after each change, read back at the next launch,
// bounded, and gone once sent, ended or unpaired.
import AsyncStorage from "@react-native-async-storage/async-storage";

import { DRAFTS_KEY, DRAFT_SAVE_MS, MAX_KEPT, draftOf, forgetDrafts, forgetDraftsOf, keepDraft, loadDrafts, saveDrafts } from "./drafts";
import { keyOf } from "./macs";
import { PROMPT_LIMIT } from "./prompt";
import { createOctetStore, octetStore, type OctetStore } from "./store";
import { info } from "./testing/builders";
import { M, applyFor, k, keyed } from "./testing/keys";
import { sessions } from "./testing/storeRig";

let store: OctetStore;
const saved = async (): Promise<{ session: string; text?: string; ahead?: string }[]> =>
  JSON.parse((await AsyncStorage.getItem(DRAFTS_KEY)) ?? "[]") as { session: string; text?: string; ahead?: string }[];
const later = async () => {
  jest.advanceTimersByTime(DRAFT_SAVE_MS);
  await saveDrafts(); // the timer's write, awaited
};
/** A new launch: memory gone, storage kept. */
const relaunch = async () => {
  forgetDrafts();
  store = createOctetStore();
  await loadDrafts(store);
};

beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  forgetDrafts();
  store = createOctetStore();
  await loadDrafts(store);
});
afterEach(() => {
  forgetDrafts();
  jest.useRealTimers();
});

describe("drafts", () => {
  it("are written a moment after the last change, and read back at the next launch", async () => {
    keepDraft(k("a"), "one");
    keepDraft(k("a"), "one two");
    expect(await saved()).toEqual([]);
    await later();
    expect(await saved()).toEqual([{ session: k("a"), text: "one two" }]);
    await relaunch();
    expect(draftOf(k("a"))).toBe("one two");
  });

  it("an emptied field forgets its draft", async () => {
    keepDraft(k("a"), "x");
    await later();
    keepDraft(k("a"), "");
    await later();
    expect(await saved()).toEqual([]);
  });

  it("keep at most MAX_KEPT sessions, the latest changed, each clipped to the prompt's limit", async () => {
    for (let i = 0; i <= MAX_KEPT; i++) keepDraft(k(`s${i}`), `words ${i}`);
    keepDraft(k("s1"), "x".repeat(PROMPT_LIMIT + 10));
    await later();
    const all = await saved();
    expect(all).toHaveLength(MAX_KEPT);
    expect(all.map((d) => d.session)).not.toContain(k("s0"));
    expect(all.at(-1)).toEqual({ session: k("s1"), text: "x".repeat(PROMPT_LIMIT) });
  });

  it("the store's words for a prompt (a waiting first prompt, a refused one) are in the prompt at the next launch", async () => {
    applyFor(store, M, keyed([sessions(info("a", { phase: "connecting" }), info("b"))]));
    keepDraft(k("a"), "typed");
    store.getState().setFirst(k("a"), "first words");
    store.getState().setDraft(k("b"), "refused words");
    await later();
    await relaunch();
    expect(draftOf(k("a"))).toBe("first words\ntyped");
    expect(draftOf(k("b"))).toBe("refused words");
  });

  it("go when their session ends", async () => {
    applyFor(store, M, keyed([sessions(info("a"), info("b"))]));
    keepDraft(k("a"), "for a");
    keepDraft(k("b"), "for b");
    applyFor(store, M, keyed([sessions(info("b"))]));
    await later();
    expect((await saved()).map((d) => d.session)).toEqual([k("b")]);
  });

  it("a saved draft of a session that ended while the app was closed goes once its Mac lists", async () => {
    keepDraft(k("a"), "old");
    await later();
    await relaunch();
    expect(draftOf(k("a"))).toBe("old"); // not listed yet: not known to be over
    applyFor(store, M, keyed([sessions(info("b"))]));
    expect(draftOf(k("a"))).toBe("");
  });

  it("go with their Mac when it is unpaired", async () => {
    await relaunch();
    keepDraft(k("a"), "mine");
    octetStore.getState().reset(M);
    expect(draftOf(k("a"))).toBe("");
  });

  it("of a Mac unpaired before the saved drafts were read do not come back with the read", async () => {
    const other = keyOf("m00000002", "a");
    keepDraft(k("a"), "mine");
    keepDraft(other, "theirs");
    await later();
    forgetDrafts();
    store = createOctetStore();
    const read = loadDrafts(store);
    forgetDraftsOf(M); // the read has not finished
    await read;
    expect(draftOf(k("a"))).toBe("");
    expect(draftOf(other)).toBe("theirs");
    await later();
    expect((await saved()).map((d) => d.session)).toEqual([other]);
    // Every Mac unpaired before the read: none comes back.
    forgetDrafts();
    store = createOctetStore();
    const again = loadDrafts(store);
    forgetDraftsOf();
    await again;
    expect(draftOf(other)).toBe("");
    // The read and a new launch let go of what was unpaired: the next launch reads its drafts.
    keepDraft(k("a"), "new");
    await later();
    await relaunch();
    expect(draftOf(k("a"))).toBe("new");
  });

  it("garbage saved reads as none, and a whole entry beside a broken one is kept", async () => {
    await AsyncStorage.setItem(DRAFTS_KEY, "{not json");
    await relaunch();
    expect(draftOf(k("a"))).toBe("");
    await AsyncStorage.setItem(DRAFTS_KEY, JSON.stringify([{ session: "no key", text: "x" }, { session: k("a"), text: 7 }, { session: k("b"), text: "kept" }]));
    await relaunch();
    expect(draftOf(k("b"))).toBe("kept");
  });
});
