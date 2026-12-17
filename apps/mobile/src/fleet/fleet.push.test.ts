// The Fleet with one Mac paired, as most phones are: push registration, notifications turned on and
// off and by kind, the notifications step after pairing, and push at unpair and revoke. The rig is
// src/testing/fleetRig.ts; push across several Macs is in fleet.macs.test.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Alert } from "react-native";

import { TOKEN_KEY } from ".";
import { loadSettings, saveSettings } from "../persist";
import { settle } from "../testing/async";
import { turnOffNotifications } from "../testing/push";
import { KEY, LINK, PUSH, acceptOne as accept, answer, n, oneMacRig as rig, readyWithPush, registrations, savedMac, type OneMacRig as Rig } from "../testing/fleetRig";

let mockProject: string | undefined = "11111111-2222-3333-4444-555555555555";
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { extra: { eas: { projectId: mockProject } } };
    },
  },
}));

beforeEach(async () => {
  mockProject = "11111111-2222-3333-4444-555555555555";
  await AsyncStorage.clear();
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(KEY);
  jest.clearAllMocks();
});

describe("registering for push", () => {
  it("registers the current token once after ready, when notifications are on", async () => {
    const r = await readyWithPush();
    expect(registrations(r)).toEqual([expect.objectContaining({ type: "register_push", v: 1, token: PUSH })]);
    expect(n.requestPermissionsAsync).not.toHaveBeenCalled(); // registering never prompts
    answer(r);
    await settle(30);
    expect(registrations(r)).toHaveLength(1);
    expect(r.hub.snapshot().notices).toEqual([]);
  });

  it("registers nothing when notifications are off", async () => {
    const r = await readyWithPush(false);
    expect(registrations(r)).toHaveLength(0);
    expect(n.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it("registers again after each reconnect", async () => {
    const r = await readyWithPush();
    answer(r);
    r.sockets.last.drop();
    r.clock.advance(500);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    await settle(30);
    expect(registrations(r)).toHaveLength(2);
    expect(r.sockets.all).toHaveLength(2);
  });

  it("registers the new token when the push token rotates, and not while the link is down", async () => {
    const r = await readyWithPush();
    answer(r);
    const rotated = n.addPushTokenListener.mock.calls[0]?.[0];
    expect(rotated).toBeDefined();
    n.getExpoPushTokenAsync.mockResolvedValueOnce({ type: "expo", data: "ExponentPushToken[rotated-1]" } as never);
    rotated?.({} as never);
    await settle(30);
    expect(registrations(r).map((c) => c.token)).toEqual([PUSH, "ExponentPushToken[rotated-1]"]);
    r.sockets.last.drop();
    rotated?.({} as never);
    await settle(30);
    expect(registrations(r)).toHaveLength(2); // the next ready sends it
  });

  it("stops listening for rotation when the connection is released", async () => {
    const r = await readyWithPush();
    const subscription = n.addPushTokenListener.mock.results[0]?.value as { remove: jest.Mock };
    await r.hub.unpair();
    expect(subscription.remove).toHaveBeenCalled();
  });

  it("with the permission revoked in the phone's settings tells the Mac to stop, stays on, and says so on Settings", async () => {
    n.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: "denied" } as never);
    const r = await readyWithPush();
    // The Mac would go on pushing to a phone that shows nothing: it is told "no token".
    expect(registrations(r)).toEqual([expect.objectContaining({ type: "register_push", token: null })]);
    expect(n.getExpoPushTokenAsync).not.toHaveBeenCalled();
    answer(r, "Notifications off");
    await settle(30);
    expect(r.hub.snapshot().notices).toEqual(["Notifications are off for Octet in the phone's settings."]);
    // The setting stays on, so that a permission given back registers again on the next ready.
    expect((await loadSettings()).notifications).toBe(true);
    r.sockets.last.drop();
    r.clock.advance(500);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    await settle(30);
    expect(registrations(r).map((c) => c.token)).toEqual([null, PUSH]);
    answer(r);
    await settle(30);
    expect(r.hub.snapshot().notices).toEqual([]);
  });

  it("with the permission revoked and the Mac refusing the stop, still says why on Settings", async () => {
    n.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: "denied" } as never);
    const r = await readyWithPush();
    r.sockets.last.receive({ type: "refused", req: registrations(r)[0]?.req, code: "invalid", reason: "No" });
    await settle(30);
    expect(r.hub.snapshot().notices).toEqual(["Notifications are off for Octet in the phone's settings."]);
  });

  it("shows the hub's refusal on Settings only: never a modal", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const r = await readyWithPush();
    const last = registrations(r).at(-1);
    r.sockets.last.receive({ type: "refused", req: last?.req, code: "invalid", reason: "That is not a push token" });
    await settle(30);
    expect(r.hub.snapshot().notices).toEqual(["That is not a push token"]);
    expect(alert).not.toHaveBeenCalled();
    expect(r.hub.snapshot().status).toBe("paired");
    alert.mockRestore();
  });

  it("clears an old notice when a later registration works", async () => {
    const r = await readyWithPush();
    r.sockets.last.receive({ type: "refused", req: registrations(r)[0]?.req, code: "invalid", reason: "No" });
    await settle(30);
    expect(r.hub.snapshot().notices).toEqual(["No"]);
    r.sockets.last.drop();
    r.clock.advance(500);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    await settle(30);
    answer(r);
    await settle(30);
    expect(r.hub.snapshot().notices).toEqual([]);
  });
});

describe("turning notifications on and off", () => {
  const ready = async () => {
    const r = await readyWithPush(false);
    return r;
  };

  it("on: asks permission, sends the token, and saves it on after the ack", async () => {
    const r = await ready();
    const done = r.hub.turnOnNotifications();
    await settle(30);
    expect(n.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(registrations(r)).toEqual([expect.objectContaining({ token: PUSH })]);
    expect((await loadSettings()).notifications).toBe(false); // not before the Mac says so
    answer(r);
    await expect(done).resolves.toEqual({ ok: true });
    expect((await loadSettings()).notifications).toBe(true);
  });

  it("on, denied: says so, sends nothing and stays off", async () => {
    n.requestPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: "denied" } as never);
    const r = await ready();
    await expect(r.hub.turnOnNotifications()).resolves.toEqual({
      ok: false,
      message: "Notifications are off for Octet in the phone's settings.",
    });
    expect(registrations(r)).toHaveLength(0);
    expect((await loadSettings()).notifications).toBe(false);
  });

  it("on, without a project id: says so and asks nothing", async () => {
    mockProject = undefined;
    const r = await ready();
    await expect(r.hub.turnOnNotifications()).resolves.toEqual({
      ok: false,
      message: "Notifications need this app's EAS project id. See the README.",
    });
    expect(n.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(registrations(r)).toHaveLength(0);
  });

  it("on, refused by the Mac: shows its words and stays off", async () => {
    const r = await ready();
    const done = r.hub.turnOnNotifications();
    await settle(30);
    r.sockets.last.receive({ type: "refused", req: registrations(r)[0]?.req, code: "invalid", reason: "Bad token" });
    await expect(done).resolves.toEqual({ ok: false, message: "Bad token" });
    expect((await loadSettings()).notifications).toBe(false);
  });

  it("on, waits a few seconds for the link, then gives up with the usual words", async () => {
    const r = await ready();
    r.sockets.last.drop();
    const done = r.hub.turnOnNotifications();
    await settle(30);
    r.clock.advance(8_000);
    await expect(done).resolves.toEqual({ ok: false, message: "Can't reach your Mac" });
    expect((await loadSettings()).notifications).toBe(false);
  });

  it("on, sends once the link comes back within the wait", async () => {
    const r = await ready();
    r.sockets.last.drop();
    const done = r.hub.turnOnNotifications();
    await settle(30);
    r.clock.advance(500);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    await settle(30);
    answer(r);
    await expect(done).resolves.toEqual({ ok: true });
  });

  it("off: sends an explicit null token, then saves it off", async () => {
    const r = await readyWithPush();
    answer(r);
    const done = turnOffNotifications(r.hub);
    await settle(30);
    const off = registrations(r).at(-1);
    expect(off).toMatchObject({ type: "register_push", token: null });
    expect(JSON.parse(r.sockets.last.sent.at(-1) ?? "")).toHaveProperty("token", null);
    answer(r, "Notifications off");
    await expect(done).resolves.toEqual({ ok: true });
    expect((await loadSettings()).notifications).toBe(false);
    expect(r.hub.snapshot().notices).toEqual([]);
  });

  it("off never asks for biometrics", async () => {
    const LocalAuthentication = jest.requireMock("expo-local-authentication") as { authenticateAsync: jest.Mock };
    LocalAuthentication.authenticateAsync.mockClear();
    const r = await readyWithPush();
    answer(r);
    const done = turnOffNotifications(r.hub);
    await settle(30);
    answer(r, "Notifications off");
    await done;
    expect(LocalAuthentication.authenticateAsync).not.toHaveBeenCalled();
  });

  it("off, with the Mac out of reach: stays on, so the Mac is not left sending", async () => {
    const r = await readyWithPush();
    answer(r);
    r.sockets.last.drop();
    const done = turnOffNotifications(r.hub);
    await settle(30);
    r.clock.advance(8_000);
    await expect(done).resolves.toEqual({ ok: false, message: "Can't reach your Mac" });
    expect((await loadSettings()).notifications).toBe(true);
  });

  it("with no connection both fail the same way", async () => {
    const r = rig();
    await r.hub.init();
    await expect(r.hub.turnOnNotifications()).resolves.toEqual({ ok: false, message: "Can't reach your Mac" });
    await expect(turnOffNotifications(r.hub)).resolves.toEqual({ ok: false, message: "Can't reach your Mac" });
  });
});

describe("per-kind notifications", () => {
  const KINDS = { approvals: true, errors: true, turns: false };
  /** Ready, with the master switch on and `kinds` saved; the registration made at ready is answered. */
  const on = async (kinds = KINDS) => {
    await saveSettings({ pushKinds: kinds });
    const r = await readyWithPush(true);
    answer(r);
    await settle(30);
    return r;
  };
  const last = (r: Rig) => registrations(r).at(-1);

  it("turning a kind on sends the token with all three kinds, and saves them after the ack", async () => {
    const r = await on();
    const done = r.hub.setPushKind("turns", true);
    await settle(30);
    expect(last(r)).toMatchObject({ type: "register_push", token: PUSH, kinds: { approvals: true, errors: true, turns: true } });
    expect((await loadSettings()).pushKinds).toEqual(KINDS); // not before the Mac says so
    answer(r);
    await expect(done).resolves.toEqual({ ok: true });
    expect((await loadSettings()).pushKinds).toEqual({ approvals: true, errors: true, turns: true });
    expect((await loadSettings()).notifications).toBe(true);
  });

  it("turning a kind off sends the rest as they are and keeps notifications on", async () => {
    const r = await on();
    const done = r.hub.setPushKind("errors", false);
    await settle(30);
    expect(last(r)).toMatchObject({ token: PUSH, kinds: { approvals: true, errors: false, turns: false } });
    answer(r);
    await expect(done).resolves.toEqual({ ok: true });
    expect((await loadSettings()).pushKinds).toEqual({ approvals: true, errors: false, turns: false });
    expect((await loadSettings()).notifications).toBe(true);
  });

  it("turning the last kind off sends a null token: notifications are off", async () => {
    const r = await on({ approvals: false, errors: true, turns: false });
    const done = r.hub.setPushKind("errors", false);
    await settle(30);
    expect(last(r)).toMatchObject({ type: "register_push", token: null });
    answer(r, "Notifications off");
    await expect(done).resolves.toEqual({ ok: true });
    const saved = await loadSettings();
    expect(saved.notifications).toBe(false);
    expect(saved.pushKinds).toEqual({ approvals: false, errors: false, turns: false });
  });

  it("turning a kind on while notifications are off asks permission, turns them on, and sends the defaults plus that kind", async () => {
    const r = await readyWithPush(false);
    const done = r.hub.setPushKind("turns", true);
    await settle(30);
    expect(n.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(registrations(r)).toEqual([expect.objectContaining({ token: PUSH, kinds: { approvals: true, errors: true, turns: true } })]);
    expect((await loadSettings()).notifications).toBe(false);
    answer(r);
    await expect(done).resolves.toEqual({ ok: true });
    const saved = await loadSettings();
    expect(saved.notifications).toBe(true);
    expect(saved.pushKinds).toEqual({ approvals: true, errors: true, turns: true });
  });

  it("the defaults, not the kinds kept from before, are what a first kind brings when notifications are off", async () => {
    await saveSettings({ pushKinds: { approvals: false, errors: false, turns: false } });
    const r = await readyWithPush(false);
    const done = r.hub.setPushKind("approvals", true);
    await settle(30);
    expect(registrations(r)).toEqual([expect.objectContaining({ kinds: { approvals: true, errors: true, turns: false } })]);
    answer(r);
    await done;
  });

  it("with notifications off and the permission denied, sends nothing and changes nothing", async () => {
    n.requestPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: "denied" } as never);
    const r = await readyWithPush(false);
    await expect(r.hub.setPushKind("turns", true)).resolves.toEqual({
      ok: false,
      message: "Notifications are off for Octet in the phone's settings.",
    });
    expect(registrations(r)).toHaveLength(0);
    expect((await loadSettings()).notifications).toBe(false);
    expect((await loadSettings()).pushKinds).toEqual(KINDS);
  });

  it("with notifications on and the permission taken away, never prompts, sends nothing, and changes nothing", async () => {
    const r = await on();
    n.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: "denied" } as never);
    await expect(r.hub.setPushKind("turns", true)).resolves.toMatchObject({ ok: false });
    expect(n.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(registrations(r)).toHaveLength(1);
    expect((await loadSettings()).pushKinds).toEqual(KINDS);
  });

  it("the Mac refusing it leaves the kinds as they were and says the Mac's words", async () => {
    const r = await on();
    const done = r.hub.setPushKind("turns", true);
    await settle(30);
    r.sockets.last.receive({ type: "refused", req: last(r)?.req, code: "invalid", reason: "Bad kinds" });
    await expect(done).resolves.toEqual({ ok: false, message: "Bad kinds" });
    expect((await loadSettings()).pushKinds).toEqual(KINDS);
  });

  it("with the Mac out of reach waits a few seconds, then leaves the kinds as they were", async () => {
    const r = await on();
    r.sockets.last.drop();
    const done = r.hub.setPushKind("turns", true);
    await settle(30);
    r.clock.advance(8_000);
    await expect(done).resolves.toEqual({ ok: false, message: "Can't reach your Mac" });
    expect((await loadSettings()).pushKinds).toEqual(KINDS);
    expect((await loadSettings()).notifications).toBe(true);
  });

  it("with no connection fails the same way", async () => {
    const r = rig();
    await r.hub.init();
    await expect(r.hub.setPushKind("turns", true)).resolves.toEqual({ ok: false, message: "Can't reach your Mac" });
  });

  it("two at once go one after the other, each from what the one before saved", async () => {
    const r = await on();
    const a = r.hub.setPushKind("turns", true);
    const b = r.hub.setPushKind("errors", false);
    await settle(30);
    expect(registrations(r)).toHaveLength(2); // the one at ready, and the first
    answer(r);
    await expect(a).resolves.toEqual({ ok: true });
    await settle(30);
    expect(last(r)).toMatchObject({ kinds: { approvals: true, errors: false, turns: true } });
    answer(r);
    await expect(b).resolves.toEqual({ ok: true });
    expect((await loadSettings()).pushKinds).toEqual({ approvals: true, errors: false, turns: true });
  });

  it("the registration made at ready carries the saved kinds", async () => {
    await saveSettings({ pushKinds: { approvals: false, errors: true, turns: true } });
    const r = await readyWithPush(true);
    expect(registrations(r)).toEqual([expect.objectContaining({ token: PUSH, kinds: { approvals: false, errors: true, turns: true } })]);
  });

  it("turning notifications on (the step after pairing) sends the saved kinds, or the defaults when none is on", async () => {
    const r = await readyWithPush(false);
    const done = r.hub.turnOnNotifications();
    await settle(30);
    expect(last(r)).toMatchObject({ token: PUSH, kinds: KINDS });
    answer(r);
    await done;
    await saveSettings({ notifications: false, pushKinds: { approvals: false, errors: false, turns: false } });
    const again = r.hub.turnOnNotifications();
    await settle(30);
    expect(last(r)).toMatchObject({ token: PUSH, kinds: KINDS });
    answer(r);
    await again;
    expect((await loadSettings()).pushKinds).toEqual(KINDS);
  });

  it("unpairing puts the kinds back to the defaults: a new pairing starts there on the Mac", async () => {
    const r = await on({ approvals: false, errors: false, turns: true });
    await r.hub.unpair();
    expect((await loadSettings()).pushKinds).toEqual(KINDS);
  });
});

describe("the notifications step after pairing", () => {
  it("offers itself after a pairing when the app has a project id, and holds Pair until it is done", async () => {
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    await pending;
    expect(r.hub.snapshot()).toMatchObject({ status: "paired", offer: true });
    r.hub.finishOffer();
    expect(r.hub.snapshot().offer).toBe(false);
  });

  it("is skipped with no project id", async () => {
    mockProject = undefined;
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    await pending;
    expect(r.hub.snapshot()).toMatchObject({ status: "paired", offer: false });
  });

  it("turning on from the step works on the connection pairing made", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    await pending;
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    const done = r.hub.turnOnNotifications();
    await settle(30);
    answer(r);
    await expect(done).resolves.toEqual({ ok: true });
    expect((await loadSettings()).notifications).toBe(true);
  });
});

describe("unpair and push", () => {
  it("tells the Mac to stop before the connection goes, and does not wait on the answer", async () => {
    const r = await readyWithPush();
    answer(r);
    const socket = r.sockets.last;
    const done = r.hub.unpair();
    expect(r.hub.snapshot().status).toBe("unpaired"); // synchronously
    await done; // the Mac has not answered, and unpair finished anyway
    expect(socket.commandsOf("register_push").at(-1)).toMatchObject({ token: null });
    expect(socket.closed).toBe(false); // the goodbye is still on its way
    answer(r, "Notifications off");
    await settle(30);
    expect(socket.closed).toBe(true);
    expect((await loadSettings()).notifications).toBe(false);
    // The Mac heard it, so the phone keeps its registration with the push service.
    expect(n.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it("tells the Mac to forget the Live Activity's tokens too, first, so the hub has it before the goodbye's answer", async () => {
    const r = await readyWithPush();
    answer(r);
    const socket = r.sockets.last;
    await r.hub.unpair();
    const types = socket.commands().map((c) => c.type);
    const clear = types.lastIndexOf("clear_activity");
    expect(clear).toBeGreaterThanOrEqual(0);
    expect(clear).toBeLessThan(types.lastIndexOf("register_push"));
    // Its answer, or a refusal, changes nothing: the goodbye ends on register_push's.
    const sent = socket.commandsOf("clear_activity")[0];
    socket.receive({ type: "refused", req: sent?.req, code: "invalid", reason: "no" });
    answer(r, "Notifications off");
    await settle(30);
    expect(socket.closed).toBe(true);
    expect(n.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it("closes the connection after 2 s if the Mac never answers, and drops the push registration", async () => {
    const r = await readyWithPush();
    answer(r);
    const socket = r.sockets.last;
    await r.hub.unpair();
    r.clock.advance(1_999);
    expect(socket.closed).toBe(false);
    expect(n.unregisterForNotificationsAsync).not.toHaveBeenCalled();
    r.clock.advance(1);
    await settle(30);
    expect(socket.closed).toBe(true);
    expect(r.clock.pending).toBe(0);
    // Expo then reports the token as gone, and the hub drops it.
    expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it("a refused goodbye changes nothing: it still unpairs, and drops the push registration", async () => {
    const r = await readyWithPush();
    answer(r);
    await r.hub.unpair();
    const last = registrations(r).at(-1);
    r.sockets.last.receive({ type: "refused", req: last?.req, code: "invalid", reason: "no" });
    await settle(30);
    expect(r.sockets.last.closed).toBe(true);
    expect(r.hub.snapshot()).toMatchObject({ status: "unpaired", notice: null });
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
    expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it("with the link down there is nothing to send: it closes at once and drops the push registration", async () => {
    const r = await readyWithPush();
    answer(r);
    r.sockets.last.drop();
    const socket = r.sockets.last;
    await r.hub.unpair();
    await settle(30);
    expect(socket.commandsOf("register_push").filter((c) => c.token === null)).toHaveLength(0);
    expect(socket.commandsOf("clear_activity")).toHaveLength(0);
    expect(r.hub.snapshot().status).toBe("unpaired");
    expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it("a push registration that will not drop is no failure: it still unpairs, quietly", async () => {
    n.unregisterForNotificationsAsync.mockRejectedValueOnce(new Error("no native module"));
    const r = await readyWithPush();
    answer(r);
    r.sockets.last.drop();
    await r.hub.unpair();
    await settle(30);
    expect(n.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(r.hub.snapshot()).toMatchObject({ status: "unpaired", notice: null });
  });

  it("the Mac's goodbye does not feed the store, and a new pairing is not held up", async () => {
    const r = await readyWithPush();
    answer(r);
    await r.hub.unpair();
    r.sockets.last.receive({
      type: "sessions",
      sessions: [{ id: "1-2", engine: "claude", workspace: "/w", mode: "ask", phase: "idle", approvals: 0, from_phone: false }],
    });
    r.clock.advance(50);
    expect(r.store.getState().sessions).toHaveLength(0);
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    await expect(pending).resolves.toEqual({ ok: true, macName: "mac" });
  });
});

describe("push operations run one at a time", () => {
  it("a turn-off during the registration made at ready is sent after it, so the Mac ends off", async () => {
    let giveToken: (t: { type: string; data: string }) => void = () => {};
    n.getExpoPushTokenAsync.mockReturnValueOnce(new Promise((resolve) => (giveToken = resolve)) as never);
    await savedMac({ notifications: true });
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    await settle(30); // the registration waits for its token
    const off = turnOffNotifications(r.hub);
    await settle(30);
    expect(registrations(r)).toHaveLength(0); // nothing went out of turn
    giveToken({ type: "expo", data: PUSH });
    await settle(30);
    answer(r);
    await settle(30);
    answer(r, "Notifications off");
    await expect(off).resolves.toEqual({ ok: true });
    expect(registrations(r).map((c) => c.token)).toEqual([PUSH, null]);
    expect((await loadSettings()).notifications).toBe(false);
  });

  it("a registration that finds notifications turned off while it waited for the token sends nothing", async () => {
    let giveToken: (t: { type: string; data: string }) => void = () => {};
    n.getExpoPushTokenAsync.mockReturnValueOnce(new Promise((resolve) => (giveToken = resolve)) as never);
    await savedMac({ notifications: true });
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    r.sockets.last.open();
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    await settle(30);
    await saveSettings({ notifications: false });
    giveToken({ type: "expo", data: PUSH });
    await settle(30);
    expect(registrations(r)).toHaveLength(0);
  });
});

describe("a push token that never comes", () => {
  afterEach(() => jest.useRealTimers());

  it("turning on gives up after 15 s with the usual words, so the switch is free again", async () => {
    const r = await readyWithPush(false);
    jest.useFakeTimers();
    n.getExpoPushTokenAsync.mockReturnValue(new Promise(() => {}) as never);
    let result: unknown;
    void r.hub.turnOnNotifications().then((value) => (result = value));
    await jest.advanceTimersByTimeAsync(14_999);
    expect(result).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ ok: false, message: "Couldn't turn on notifications. Try again." });
    expect(registrations(r)).toHaveLength(0);
    expect((await loadSettings()).notifications).toBe(false);
  });

  it("a fetch that hangs at ready does not hold up a later turn-off", async () => {
    jest.useFakeTimers();
    n.getExpoPushTokenAsync.mockReturnValueOnce(new Promise(() => {}) as never);
    const r = await readyWithPush();
    let result: unknown;
    void turnOffNotifications(r.hub).then((value) => (result = value));
    await settle(30);
    expect(registrations(r)).toHaveLength(0); // waiting its turn behind the hung fetch
    await jest.advanceTimersByTimeAsync(15_000);
    expect(registrations(r).map((c) => c.token)).toEqual([null]);
    answer(r, "Notifications off");
    await jest.advanceTimersByTimeAsync(0);
    expect(result).toEqual({ ok: true });
    expect((await loadSettings()).notifications).toBe(false);
  });
});

describe("a stale answer", () => {
  it("an ack for a turn-on that the unpair overtook saves nothing", async () => {
    const r = await readyWithPush(false);
    const socket = r.sockets.last;
    const done = r.hub.turnOnNotifications();
    await settle(30);
    const turnOn = registrations(r)[0];
    await r.hub.unpair();
    socket.receive({ type: "ack", req: turnOn?.req, message: "Notifications on" });
    await expect(done).resolves.toMatchObject({ ok: false });
    await settle(30);
    expect((await loadSettings()).notifications).toBe(false);
  });
});

describe("a revoke", () => {
  it("also turns notifications off, so that the next pairing starts off", async () => {
    const r = await readyWithPush();
    answer(r);
    expect((await loadSettings()).notifications).toBe(true);
    r.sockets.last.receive({ type: "refused", req: 0, reason: "This device was revoked", code: "revoked" });
    await settle(30);
    expect(r.hub.snapshot().status).toBe("unpaired");
    expect((await loadSettings()).notifications).toBe(false);
  });
});
