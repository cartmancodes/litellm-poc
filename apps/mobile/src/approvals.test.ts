import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";
import * as Haptics from "expo-haptics";
import * as LocalAuthentication from "expo-local-authentication";

import { ARM_MS, NO_FACE_ID, allowAll, approvalKey, createAnswerLedger, useAllowAll } from "./approvals";
import { Refusal, type RequestBody } from "./client/HubClient";
import { inboxOf, type InboxItem } from "./inbox";
import { keyOf } from "./macs";
import { saveSettings } from "./persist";
import type { SessionInfo } from "./protocol";
import { octetStore } from "./store";
import { gist, info, waiting } from "./testing/builders";
import { stubSend } from "./testing/fakes";
import { M, applyFor, applyM, k } from "./testing/keys";
import { flush } from "./testing/ui";

const auth = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;

beforeEach(async () => {
  await AsyncStorage.clear();
  auth.authenticateAsync.mockClear();
});

describe("allowAll", () => {
  it("asks Face ID once for the batch, then answers each in order", async () => {
    await saveSettings({ faceId: true });
    const order: number[] = [];
    const result = await allowAll([1, 2, 3], async (n) => void order.push(n));
    expect(result).toBe("ok");
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
    expect(auth.authenticateAsync.mock.calls[0]?.[0]?.promptMessage).toBe("Allow 3 requests once");
    expect(order).toEqual([1, 2, 3]);
  });

  it("answers nothing when Face ID fails or is not set up", async () => {
    await saveSettings({ faceId: true });
    const answer = jest.fn(async () => undefined);
    auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: "user_cancel" });
    expect(await allowAll([1, 2], answer)).toBe("failed");
    auth.isEnrolledAsync.mockResolvedValueOnce(false);
    expect(await allowAll([1, 2], answer)).toBe("unavailable");
    expect(answer).not.toHaveBeenCalled();
  });

  it("asks nothing with the setting off, and nothing for an empty batch", async () => {
    await saveSettings({ faceId: false });
    const answer = jest.fn(async () => undefined);
    expect(await allowAll([1], answer)).toBe("ok");
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    await saveSettings({ faceId: true });
    expect(await allowAll([], answer)).toBe("ok");
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it("one failed answer does not stop the rest", async () => {
    const order: number[] = [];
    await allowAll([1, 2], async (n) => {
      order.push(n);
      if (n === 1) throw new Error("refused");
    });
    expect(order).toEqual([1, 2]);
  });
});

describe("the answer ledger", () => {
  it("lets one answer out per request, and none once it was answered", () => {
    const ledger = createAnswerLedger();
    const key = approvalKey("s", gist(1));
    expect(ledger.claim(key)).toBe(true);
    expect(ledger.claim(key)).toBe(false);
    ledger.finish(key, false); // refused: it may be tried again
    expect(ledger.claim(key)).toBe(true);
    ledger.finish(key, true);
    expect(ledger.claim(key)).toBe(false);
  });

  it("publishes what it has given as a new set on each change, for a screen to count", () => {
    const ledger = createAnswerLedger();
    const key = approvalKey("s", gist(1));
    const heard = jest.fn();
    const off = ledger.subscribe(heard);
    const before = ledger.snapshot();
    ledger.claim(key);
    ledger.finish(key, false);
    expect(heard).not.toHaveBeenCalled();
    expect(ledger.snapshot()).toBe(before);
    ledger.claim(key);
    ledger.finish(key, true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(ledger.snapshot().has(key)).toBe(true);
    expect(ledger.given(key)).toBe(true);
    ledger.keep([]);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(ledger.snapshot().has(key)).toBe(false);
    off();
  });

  it("forgets a request that is no longer listed, so one that comes back is new", () => {
    const ledger = createAnswerLedger();
    const key = approvalKey("s", gist(1));
    ledger.claim(key);
    ledger.finish(key, true);
    ledger.keep([approvalKey("s", gist(2))]);
    expect(ledger.claim(key)).toBe(true);
  });

  it("keys a request by its session, id and what it asks", () => {
    expect(approvalKey("s", gist(1))).not.toBe(approvalKey("t", gist(1)));
    expect(approvalKey("s", gist(1))).not.toBe(approvalKey("s", gist(2)));
    expect(approvalKey("s", gist(1))).not.toBe(approvalKey("s", { ...gist(1), summary: { ...gist(1).summary, command: "rm" } }));
  });
});

describe("useAllowAll", () => {
  /** A second Mac, for the rules that hold only with several paired. */
  const OTHER = "m00000002";
  type Props = Parameters<typeof useAllowAll>[0];
  type Answer = { type: "ack"; req: number; message: string };

  beforeEach(() => {
    jest.useFakeTimers();
    octetStore.getState().reset();
    jest.mocked(Haptics.notificationAsync).mockClear();
  });
  afterEach(() => jest.useRealTimers());

  /** The Needs you cards of what the store lists now, as the Inbox makes them. */
  const needsNow = (): InboxItem[] => inboxOf(octetStore.getState().sessions, { mac: "mac", now: 0 }).needs;
  /** The key of hub session `id`'s front approval on Mac M, as the store lists it now. */
  const keyNow = (id: string): string => {
    const row = octetStore.getState().sessions.find((s) => s.id === k(id));
    if (!row?.approval) throw new Error(`${id} waits on nothing`);
    return approvalKey(row.id, row.approval);
  };
  /** The one Mac lists `rows`: its cards. */
  const listed = (rows: SessionInfo[]): InboxItem[] => {
    applyM(octetStore, [{ v: 1, type: "sessions", sessions: rows }] as never);
    return needsNow();
  };
  /** Two whole approvals on Mac M, a then b. */
  const two = () => listed([waiting("a", gist(1), { last_activity: 30 }), waiting("b", gist(2), { last_activity: 20 })]);
  /** Every answer is taken. */
  const acks = () => jest.fn(async (_body: RequestBody): Promise<Answer> => ({ type: "ack", req: 1, message: "ok" }));
  /** What was answered, in order. */
  const sent = (send: jest.Mock) => send.mock.calls.map(([b]: [{ session: string; approval: number; allow: boolean }]) => [b.session, b.approval, b.allow]);
  /** Makes the next Face ID prompt wait; returns what settles it. */
  const deferAuth = () => {
    let settle: (ok: boolean) => void = () => undefined;
    auth.authenticateAsync.mockImplementationOnce(
      () => new Promise((resolve) => (settle = (ok) => resolve(ok ? { success: true } : { success: false, error: "user_cancel" }))),
    );
    return (ok = true) => act(async () => settle(ok));
  };

  /** The hook over two whole approvals on Mac M, ready, its tab up and nothing over it, unless
   * `over` says otherwise (cards `over` lists are what the store already has: it is left alone).
   * `update` renders it again with some props changed. */
  async function mount(over: Partial<Props> = {}, send = acks()) {
    let props: Props = {
      ready: new Set([M]),
      macs: new Map([[M, "mac"]]),
      showing: true,
      covered: false,
      send: stubSend(send),
      ledger: createAnswerLedger(),
      ...over,
      needs: over.needs ?? two(),
    };
    const hook = await renderHook((p: Props) => useAllowAll(p), { initialProps: props });
    const update = async (next: Partial<Props>) => {
      props = { ...props, ...next };
      await hook.rerender(props);
    };
    return { ...hook, send, update, ledger: props.ledger };
  }

  it("a link that dropped during Face ID answers nothing", async () => {
    const pass = deferAuth();
    const { result, update, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press()); // the settings are read, then Face ID is up
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
    await update({ ready: new Set() }); // the link drops while Face ID is up
    await update({ ready: new Set([M]) }); // and comes back
    await pass();
    expect(send).not.toHaveBeenCalled();
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
  });

  it("answers each whole approval once when nothing moved, after one Face ID for the batch", async () => {
    const { result, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
    expect(auth.authenticateAsync.mock.calls[0]?.[0]?.promptMessage).toBe("Allow 2 requests once");
    expect(sent(send)).toEqual([
      [k("a"), 1, true],
      [k("b"), 2, true],
    ]);
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    // Both were given: there is nothing left for it to answer, and another press sends nothing.
    expect(result.current.count).toBe(0);
    expect(result.current.show).toBe(false);
    await act(async () => result.current.press());
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("with Face ID off asks nothing and answers them all", async () => {
    await saveSettings({ faceId: false });
    const { result, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("counts whole approvals not already given; with several Macs, only a ready Mac's", async () => {
    const ledger = createAnswerLedger();
    const rows = [
      waiting("a", gist(1), { last_activity: 50 }),
      waiting("b", gist(2, { command: "cat <<EOF…" }), { last_activity: 40 }), // shortened
      waiting("c", gist(3), { last_activity: 30 }), // answered from its card
      waiting("d", gist(4), { last_activity: 20 }),
    ];
    listed(rows);
    ledger.claim(keyNow("c"));
    ledger.finish(keyNow("c"), true);
    applyFor(octetStore, OTHER, [{ v: 1, type: "sessions", sessions: [waiting(keyOf(OTHER, "e"), gist(5), { last_activity: 10 })] }] as never);
    const { result, update } = await mount({ needs: needsNow(), ledger });
    // One Mac paired: every whole one not given, whatever its link.
    expect(result.current.count).toBe(3);
    await update({ ready: new Set() });
    expect(result.current.count).toBe(3);
    // Two paired: only those of a Mac that can be reached.
    await update({ macs: new Map([[M, "studio"], [OTHER, "mini"]]), ready: new Set([M]) });
    expect(result.current.count).toBe(2);
    await update({ ready: new Set([M, OTHER]) });
    expect(result.current.count).toBe(3);
    await update({ ready: new Set([OTHER]) });
    expect(result.current.count).toBe(1);
    expect(result.current.show).toBe(false);
  });

  it("shows from two it can answer, and only while its tab is up", async () => {
    const one = listed([waiting("a", gist(1))]);
    const { result, update } = await mount({ needs: one });
    expect(result.current.show).toBe(false);
    await update({ needs: two() });
    expect(result.current.show).toBe(true);
    await update({ showing: false });
    expect(result.current.show).toBe(false);
    await flush(ARM_MS);
    expect(result.current.armed).toBe(false);
  });

  it("arms ARM_MS after it shows, and again after the batch changes, the tab comes back or the cards are uncovered", async () => {
    const { result, update } = await mount();
    expect(result.current.armed).toBe(false);
    await flush(ARM_MS - 1);
    expect(result.current.armed).toBe(false);
    await flush(1);
    expect(result.current.armed).toBe(true);
    // A new request joins the batch.
    await update({ needs: listed([waiting("a", gist(1), { last_activity: 30 }), waiting("b", gist(2), { last_activity: 20 }), waiting("c", gist(3))]) });
    expect(result.current.armed).toBe(false);
    await flush(ARM_MS);
    expect(result.current.armed).toBe(true);
    // Another tab, then back.
    await update({ showing: false });
    await update({ showing: true });
    expect(result.current.armed).toBe(false);
    await flush(ARM_MS);
    expect(result.current.armed).toBe(true);
    // The drawer, or another screen, over the cards.
    await update({ covered: true });
    expect(result.current.armed).toBe(false);
    await flush(ARM_MS);
    expect(result.current.armed).toBe(false);
    await update({ covered: false });
    expect(result.current.armed).toBe(false);
    await flush(ARM_MS);
    expect(result.current.armed).toBe(true);
    // With one Mac, a link that is down leaves it showing, unarmed.
    await update({ ready: new Set() });
    expect(result.current.show).toBe(true);
    expect(result.current.armed).toBe(false);
  });

  it("is the same press, and the same values, on a render where nothing changed", async () => {
    const { result, update } = await mount();
    await flush(ARM_MS);
    const before = result.current;
    await update({});
    expect(result.current.press).toBe(before.press);
    expect(result.current).toEqual(before);
  });

  it("a press before it is armed, or while the cards are covered, sends nothing", async () => {
    const { result, update, send } = await mount();
    await act(async () => result.current.press());
    await flush(ARM_MS);
    await update({ covered: true });
    await act(async () => result.current.press());
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing when Face ID fails or is cancelled, and says nothing", async () => {
    auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: "user_cancel" });
    const { result, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    expect(send).not.toHaveBeenCalled();
    expect(result.current.failure).toBeNull();
    expect(result.current.busy).toBe(false);
  });

  it("with Face ID not set up sends nothing, and says so until the batch changes", async () => {
    auth.isEnrolledAsync.mockResolvedValueOnce(false);
    const { result, update, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    expect(send).not.toHaveBeenCalled();
    expect(result.current.failure).toBe(NO_FACE_ID);
    await update({ needs: listed([waiting("a", gist(1)), waiting("b", gist(2)), waiting("c", gist(3))]) });
    expect(result.current.failure).toBeNull();
  });

  it("answers only what is still drawn as it was tapped: one that changed or closed during Face ID is left", async () => {
    const pass = deferAuth();
    const { result, update, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    // a is answered at the desk and b asks something else; c arrives.
    await update({ needs: listed([waiting("b", gist(3), { last_activity: 20 }), waiting("c", gist(4), { last_activity: 10 })]) });
    await pass();
    expect(send).not.toHaveBeenCalled();
  });

  it("answers only its session's front approval in the store as Face ID passes, before the cards draw again", async () => {
    const pass = deferAuth();
    const { result, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    // The store moves on while Face ID is up and the cards have not drawn it yet: a is answered at
    // the desk and b asks something else.
    applyM(octetStore, [{ v: 1, type: "sessions", sessions: [info("a", { last_activity: 30 }), waiting("b", gist(3), { last_activity: 20 })] }] as never);
    await pass();
    expect(send).not.toHaveBeenCalled();
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });

  it("answers nothing if the cards are covered when Face ID passes", async () => {
    const pass = deferAuth();
    const { result, update, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    await update({ covered: true });
    await pass();
    expect(send).not.toHaveBeenCalled();
  });

  it("one refused answer does not stop the other; its words show while the batch is the same", async () => {
    // a is refused; b's ack waits.
    let ackB: () => void = () => undefined;
    const send = jest.fn(async (body: RequestBody): Promise<Answer> => {
      if (body.type === "answer" && body.session === k("a")) throw new Refusal("busy", "The Mac is busy");
      return new Promise<Answer>((resolve) => (ackB = () => resolve({ type: "ack", req: 1, message: "ok" })));
    });
    const { result, ledger } = await mount({}, send);
    await flush(ARM_MS);
    await act(async () => result.current.press());
    expect(send).toHaveBeenCalledTimes(2);
    expect(result.current.failure).toBe("The Mac is busy");
    expect(result.current.busy).toBe(true);
    await act(async () => ackB());
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(false);
    // The refused one may be tried again; the taken one is given, which changes the batch: the
    // words belonged to the one before.
    expect(ledger.given(keyNow("a"))).toBe(false);
    expect(ledger.given(keyNow("b"))).toBe(true);
    expect(result.current.count).toBe(1);
    expect(result.current.failure).toBeNull();
  });

  it("is busy while its answers are out, and a second press meanwhile does nothing", async () => {
    const acks: (() => void)[] = [];
    const send = jest.fn(
      (_body: RequestBody) => new Promise<Answer>((resolve) => void acks.push(() => resolve({ type: "ack", req: 1, message: "ok" }))),
    );
    const { result } = await mount({}, send);
    await flush(ARM_MS);
    await act(async () => result.current.press());
    expect(result.current.busy).toBe(true);
    await act(async () => result.current.press());
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    await act(async () => acks[0]?.());
    expect(result.current.busy).toBe(true);
    await act(async () => acks[1]?.());
    expect(result.current.busy).toBe(false);
  });

  it("sends nothing, and sets nothing, once it is gone while Face ID is up", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const pass = deferAuth();
    const { result, unmount, send } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    await unmount();
    await pass();
    expect(send).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("the ledger forgets an answer once its request is no longer listed", async () => {
    const { result, update, ledger } = await mount();
    await flush(ARM_MS);
    await act(async () => result.current.press());
    const [a, b] = [keyNow("a"), keyNow("b")];
    expect(ledger.given(a)).toBe(true);
    await update({ needs: listed([waiting("b", gist(2))]) });
    expect(ledger.given(a)).toBe(false);
    expect(ledger.given(b)).toBe(true);
  });
});
