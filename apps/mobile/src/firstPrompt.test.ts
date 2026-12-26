// A New session's first prompt (firstPrompt.ts): it goes at once to a session that can take a
// turn, waits for one that is connecting, and is never sent twice or after its Mac is forgotten.
import { Refusal } from "./client/HubClient";
import { ENDED_FIRST, FIRST_WAITING, FIRST_WAIT_MS, STOPPED_FIRST, lateFirst, sendFirst } from "./firstPrompt";
import { createOctetStore, type OctetStore } from "./store";
import { info } from "./testing/builders";
import { M, applyFor, k, keyed } from "./testing/keys";
import { sessions } from "./testing/storeRig";

let store: OctetStore;
const list = (...rows: Parameters<typeof info>[]) => applyFor(store, M, keyed([sessions(...rows.map((r) => info(...r)))]));

beforeEach(() => {
  jest.useFakeTimers();
  store = createOctetStore();
  store.getState().setHub(M, "ready"); // the lists below come over a ready link: they are current
});
afterEach(() => jest.useRealTimers());

describe("the waiting line", () => {
  it("fits the folded Task strip, which shows 39 characters beside TASK on an iPhone 17", () => {
    expect(FIRST_WAITING.length).toBeLessThanOrEqual(36);
  });
});

describe("sendFirst", () => {
  it("sends at once to a session that can take a turn", async () => {
    list(["s", { phase: "idle" }]);
    const send = jest.fn(() => Promise.resolve());
    await expect(sendFirst(store, k("s"), "go", send)).resolves.toBeNull();
    expect(send).toHaveBeenCalledWith("go");
    expect(store.getState().firsts.size).toBe(0);
  });

  it("waits while it connects, shows the text as waiting, and sends it once when it can", async () => {
    list(["s", { phase: "connecting" }]);
    const send = jest.fn(() => Promise.resolve());
    const outcome = sendFirst(store, k("s"), "go", send);
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().firsts.get(k("s"))).toBe("go");
    list(["s", { phase: "running" }]);
    list(["s", { phase: "idle" }]);
    await expect(outcome).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.getState().firsts.size).toBe(0);
  });

  it("a refusal once it connects keeps the text as the session's draft", async () => {
    list(["s", { phase: "connecting" }]);
    const outcome = sendFirst(store, k("s"), "go", () => Promise.reject(new Refusal("not_connected", "Wait for the connection, or /reconnect")));
    list(["s", { phase: "idle" }]);
    await expect(outcome).resolves.toBe("Wait for the connection, or /reconnect. Your text is in the prompt.");
    expect(store.getState().drafts.get(k("s"))).toBe("go");
  });

  it("counts the wait only while its Mac's list is current, and goes when one comes saying it can", async () => {
    list(["s", { phase: "connecting" }]);
    const send = jest.fn(() => Promise.resolve());
    const outcome = sendFirst(store, k("s"), "go", send);
    jest.advanceTimersByTime(FIRST_WAIT_MS - 10_000);
    store.getState().setHub(M, "offline"); // the app in the background, or the link down
    jest.advanceTimersByTime(10 * FIRST_WAIT_MS);
    store.getState().setHub(M, "ready");
    jest.advanceTimersByTime(10 * FIRST_WAIT_MS); // ready, but its list not yet come again
    expect(store.getState().firsts.get(k("s"))).toBe("go");
    list(["s", { phase: "idle" }]);
    await expect(outcome).resolves.toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("the wait counted before and after time away adds up to the bound", async () => {
    list(["s", { phase: "connecting", engine: "codex" }]);
    const outcome = sendFirst(store, k("s"), "go", () => Promise.resolve());
    jest.advanceTimersByTime(FIRST_WAIT_MS / 2);
    store.getState().setHub(M, "offline");
    jest.advanceTimersByTime(10 * FIRST_WAIT_MS);
    store.getState().setHub(M, "ready");
    list(["s", { phase: "connecting", engine: "codex" }]);
    jest.advanceTimersByTime(FIRST_WAIT_MS / 2 - 1);
    expect(store.getState().firsts.has(k("s"))).toBe(true);
    jest.advanceTimersByTime(1);
    await expect(outcome).resolves.toBe(lateFirst("Codex"));
  });

  it("past the wait the text is the session's draft and nothing is sent, even when it connects later", async () => {
    list(["s", { phase: "connecting", engine: "codex" }]);
    const send = jest.fn(() => Promise.resolve());
    const outcome = sendFirst(store, k("s"), "go", send);
    jest.advanceTimersByTime(FIRST_WAIT_MS);
    await expect(outcome).resolves.toBe(lateFirst("Codex"));
    list(["s", { phase: "idle" }]);
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts.get(k("s"))).toBe("go");
    expect(store.getState().firsts.size).toBe(0);
  });

  it("a stop keeps the text; an end says so", async () => {
    list(["s", { phase: "connecting" }], ["t", { phase: "connecting" }]);
    const send = jest.fn(() => Promise.resolve());
    const stopped = sendFirst(store, k("s"), "one", send);
    const ended = sendFirst(store, k("t"), "two", send);
    list(["s", { phase: "stopped" }]);
    await expect(stopped).resolves.toBe(STOPPED_FIRST);
    await expect(ended).resolves.toBe(ENDED_FIRST);
    expect(store.getState().drafts.get(k("s"))).toBe("one");
    expect(send).not.toHaveBeenCalled();
  });

  it("its Mac unpaired meanwhile: nothing is sent and nothing said", async () => {
    list(["s", { phase: "connecting" }]);
    const send = jest.fn(() => Promise.resolve());
    const outcome = sendFirst(store, k("s"), "go", send);
    store.getState().reset(M);
    await expect(outcome).resolves.toBeNull();
    list(["s", { phase: "idle" }]);
    jest.advanceTimersByTime(FIRST_WAIT_MS);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().drafts.size).toBe(0);
  });

  it("its Mac unpaired while it is offline and the wait paused: the waiter stops, nothing is sent, no timer is left", async () => {
    list(["s", { phase: "connecting" }]);
    const send = jest.fn(() => Promise.resolve());
    const outcome = sendFirst(store, k("s"), "go", send);
    jest.advanceTimersByTime(FIRST_WAIT_MS / 2);
    store.getState().setHub(M, "offline");
    expect(jest.getTimerCount()).toBe(0); // paused
    store.getState().reset(M);
    await expect(outcome).resolves.toBeNull();
    expect(jest.getTimerCount()).toBe(0);
    store.getState().setHub(M, "ready");
    list(["s", { phase: "idle" }]);
    jest.advanceTimersByTime(10 * FIRST_WAIT_MS);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(store.getState().firsts.size).toBe(0);
    expect(store.getState().drafts.size).toBe(0);
  });
});
