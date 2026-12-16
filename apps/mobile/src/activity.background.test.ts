// The Live Activity's background work: the app kept running until a background send settles, and
// the hand-over in the background. The native module is a fake here (the rig is
// src/testing/liveRig.ts): the wrapper's own fallback is tested in modules/octet-live.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { A, B, MINI, MINI_CHANNEL, MINI_NAME, STUDIO, STUDIO_CHANNEL, STUDIO_NAME, approval, rig, urlOf, type LiveRig } from "./testing/liveRig";
import { settle } from "./testing/async";
import { info } from "./testing/builders";
import { HAND_OVER_MS, tokenKeyOf } from "./fleet";
import * as persist from "./persist";
import { saveSettings } from "./persist";

jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

beforeEach(async () => {
  await AsyncStorage.clear();
  for (const id of [STUDIO, MINI]) await SecureStore.deleteItemAsync(tokenKeyOf(id));
});

describe("the app is kept running until a background send settles", () => {
  const background = async (r: LiveRig) => {
    r.fleet.setForeground(false);
    r.live.setForeground(false);
    await settle();
    // Leaving with nothing on its way settles once (any hold from a token as it left); the
    // hand-overs below are counted from here.
    expect(r.api.handOversSettled).toBe(1);
    r.api.handOversSettled = 0;
  };
  const ID = "6F9619FF-8B86-D011-B42D-00C04FC964FF";
  const id = (n: number) => ID.slice(0, -2) + String(n).padStart(2, "0");
  /** The newest background connection: it says welcome, and answers its one request with `reply`. */
  const answer = async (r: LiveRig, type: string, reply: (req: unknown) => object) => {
    const socket = r.sockets.all.at(-1);
    socket?.open();
    socket?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    expect(r.api.settledDenies.length + r.api.handOversSettled).toBe(0); // not before the answer
    const req = socket?.commandsOf(type)[0]?.req;
    socket?.receive(reply(req));
    await settle();
  };

  it.each([
    ["acked", (req: unknown) => ({ type: "ack", req, message: "answered" })],
    ["refused", (req: unknown) => ({ type: "refused", req, code: "not_allowed", reason: "No such approval" })],
  ])("a background Deny the Mac %s is settled once", async (_what, reply) => {
    const r = await rig();
    await background(r);
    r.api.deny({ mac: MINI_CHANNEL, session: A, approval: "5", id: id(1) });
    await settle();
    await answer(r, "answer", reply);
    expect(r.api.settledDenies).toEqual([id(1)]);
    await r.advance(HAND_OVER_MS);
    expect(r.api.settledDenies).toEqual([id(1)]);
  });

  it("a background Deny that is lost (no answer in 10 s) is settled once, and not again when it goes later", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await background(r);
    r.api.deny({ mac: STUDIO_CHANNEL, session: A, approval: "5", id: id(2) });
    await settle();
    expect(r.api.settledDenies).toEqual([]);
    await r.advance(HAND_OVER_MS);
    expect(r.api.settledDenies).toEqual([id(2)]);
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    await r.ready(STUDIO_NAME);
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toHaveLength(1);
    expect(r.api.settledDenies).toEqual([id(2)]);
  });

  it("a Deny that sends nothing, or goes over the link, or waits for it, is settled once", async () => {
    const r = await rig();
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(3) }), info(B)]);
    r.api.deny({ mac: STUDIO_CHANNEL, session: A, approval: "3", id: id(3) }); // over the link
    r.api.deny({ mac: STUDIO_CHANNEL, session: A, approval: "3", id: id(4) }); // the same again
    r.api.deny({ mac: "evil.example.com", session: A, approval: "3", id: id(5) }); // no such Mac
    r.api.deny({ mac: STUDIO_CHANNEL, session: A, approval: "3x", id: id(6) }); // no approval id
    r.api.deny({ mac: STUDIO_CHANNEL, session: B, approval: "7", id: id(7) }); // nothing waits there
    await settle();
    expect(r.api.settledDenies.sort()).toEqual([id(4), id(5), id(6), id(7)].sort());
    const [sent] = r.socketOf(STUDIO_NAME).commandsOf("answer");
    r.socketOf(STUDIO_NAME).receive({ type: "ack", req: sent?.req, message: "answered" });
    await settle();
    expect(r.api.settledDenies.filter((d) => d === id(3))).toHaveLength(1);
    // Out of reach in front: held for the link, and settled now.
    r.socketOf(MINI_NAME).drop();
    await settle();
    r.api.deny({ mac: MINI_CHANNEL, session: A, approval: "4", id: id(8) });
    await settle();
    expect(r.api.settledDenies.filter((d) => d === id(8))).toHaveLength(1);
    await r.advance(60_000);
    await r.ready(MINI_NAME);
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toHaveLength(1);
    expect(r.api.settledDenies).toHaveLength(6);
  });

  it("a Deny handed over before the pairings are read is settled once it is sent", async () => {
    const { sockets, fleet, api, live } = await rig({ macs: [STUDIO_NAME], launch: "cold" });
    api.deny({ mac: STUDIO_CHANNEL, session: A, approval: "6", id: id(9) });
    expect(api.settledDenies).toEqual([]);
    await fleet.init();
    await settle();
    const socket = sockets.last;
    socket.open();
    socket.receive({ type: "welcome", device: "iPhone" });
    await settle();
    expect(api.settledDenies).toEqual([]);
    socket.receive({ type: "ack", req: socket.commandsOf("answer")[0]?.req, message: "answered" });
    await settle();
    expect(api.settledDenies).toEqual([id(9)]);
    live.stop();
  });

  it.each([
    ["acked", (req: unknown) => ({ type: "ack", req, message: "Activity registered" })],
    ["refused", (req: unknown) => ({ type: "refused", req, code: "invalid", reason: "No" })],
  ])("a hand-over the owner %s is settled once", async (_what, reply) => {
    const r = await rig();
    await background(r);
    r.api.pushToken("cd34", "hub-started");
    r.api.pushToken("cd34", "hub-started"); // said twice: one hand-over
    await settle();
    await answer(r, "register_activity", reply);
    expect(r.api.handOversSettled).toBe(1);
    await r.advance(HAND_OVER_MS);
    expect(r.api.handOversSettled).toBe(1);
  });

  it("a hand-over that is lost (no answer in 10 s) is settled once", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await background(r);
    r.api.pushToken("cd34", "a");
    await settle();
    expect(r.api.handOversSettled).toBe(0);
    await r.advance(HAND_OVER_MS);
    expect(r.api.handOversSettled).toBe(1);
  });

  it("a token in the background with nothing to hand over is settled at once", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.api.pushToken("cd34", "a");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await background(r);
    r.api.pushToken("cd34", "a"); // the owner has it already
    await settle();
    expect(r.api.handOversSettled).toBe(1);
  });

  it("a token that came as the app was leaving, sent over the link, is settled when the app is in the background", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    // The native side holds background time for it (the app was leaving); JS still thought it was
    // in front, and sent it over the link.
    r.api.pushToken("cd34", "a");
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(1);
    expect(r.api.handOversSettled).toBe(0);
    r.live.setForeground(false);
    expect(r.api.handOversSettled).toBe(1);
  });

  it("leaving the front settles nothing while a hand-over is on its way; its end does", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await background(r);
    const left = r.api.handOversSettled; // 0: counted from the leave
    r.api.pushToken("cd34", "a");
    await settle();
    r.live.setForeground(true);
    r.live.setForeground(false); // back and away again, the hand-over still out
    expect(r.api.handOversSettled).toBe(left);
    await r.advance(HAND_OVER_MS);
    expect(r.api.handOversSettled).toBe(left + 1);
  });

  it("a cold launch in the background for a token is settled only after the hand-over it waited for", async () => {
    const { sockets, fleet, api, live } = await rig({ macs: [STUDIO_NAME], launch: "cold" });
    api.pushToken("cd34", "hub-started"); // before the settings or the pairings are read
    expect(api.handOversSettled).toBe(0);
    await fleet.init();
    await settle();
    expect(api.handOversSettled).toBe(0);
    const [socket] = sockets.all;
    socket?.open();
    socket?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    socket?.receive({ type: "ack", req: socket.commandsOf("register_activity")[0]?.req, message: "Activity registered" });
    await settle();
    expect(api.handOversSettled).toBe(1);
    live.stop();
  });

  it("launched in the background with the switch off, the hand-over's hold is released", async () => {
    await saveSettings({ liveActivity: false });
    // The controller reads the setting after the Fleet has read the pairings: no later change of
    // the Fleet's is left to release the hold.
    let readSetting = (): void => undefined;
    const setting = jest
      .spyOn(persist, "loadSettings")
      .mockImplementationOnce(() => new Promise((resolve) => (readSetting = () => resolve(persist.loadSettings()))));
    const { fleet, api, live } = await rig({ macs: [STUDIO_NAME], launch: "cold" });
    setting.mockRestore(); // the controller's one read is the slow one
    api.pushToken("cd34", "hub-started"); // the token iOS launched the app for
    await fleet.init();
    await settle();
    expect(api.handOversSettled).toBe(0); // not before the setting is read
    readSetting();
    await settle();
    expect(api.handOversSettled).toBe(1);
    expect(api.of("end")).toHaveLength(1); // and the activity, unwanted, is ended
    live.stop();
  });
});

describe("the hand-over in the background", () => {
  /** The app goes to the background, as the shell does it: every link closes. */
  const background = async (r: LiveRig) => {
    r.fleet.setForeground(false);
    r.live.setForeground(false);
    await settle();
  };

  it("an activity token that comes in the background goes to the owner alone, over a background connection that only registers, and closes", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await background(r);
    const before = r.sockets.all.length;
    r.api.pushToken("cd34", "hub-started");
    r.api.pushToken("cd34", "hub-started"); // said twice: one hand-over
    await settle();
    const opened = r.sockets.all.slice(before);
    expect(opened.map((s) => s.url)).toEqual([urlOf(STUDIO_NAME)]);
    const [studio] = opened;
    studio?.open();
    studio?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    expect(studio?.commands().map((c) => c.type)).toEqual(["hello", "register_activity"]);
    // The hub isn't to take it for the app in front.
    expect(studio?.commandsOf("hello")[0]).toMatchObject({ background: true });
    expect(studio?.commandsOf("register_activity")[0]).toMatchObject({ token: "cd34", start_token: "ab12" });
    studio?.receive({ type: "ack", req: studio.commandsOf("register_activity")[0]?.req, message: "Activity registered" });
    await settle();
    expect(studio?.closed).toBe(true);
    expect(r.clock.pending).toBe(0);

    // Back in the foreground: studio has it already; mini is the other Mac and gets none.
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    for (const host of [STUDIO_NAME, MINI_NAME]) await r.ready(host);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([]);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toEqual([]);
  });

  it("a hand-over the owner never answers is closed at the end of the window, and told over the link back in the foreground", async () => {
    const r = await rig();
    await background(r);
    const before = r.sockets.all.length;
    r.api.pushToken("cd34", "a");
    await settle();
    const [studio] = r.sockets.all.slice(before);
    studio?.open();
    studio?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    await r.advance(HAND_OVER_MS);
    expect(studio?.closed).toBe(true);
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    await r.ready(STUDIO_NAME);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([expect.objectContaining({ token: "cd34" })]);
  });

  it("a cold launch in the background for the token: handed over to the owner once the settings and pairings are read, once", async () => {
    // iOS launches the app in the background: the shell starts, nothing is in the foreground.
    const { sockets, fleet, api, live } = await rig({ launch: "cold" });
    api.pushToken("cd34", "hub-started"); // before the settings or the pairings are read
    api.pushToken("cd34", "hub-started");
    expect(sockets.all).toEqual([]);
    await fleet.init();
    await settle();
    // To the owner alone: the first paired Mac, with none saved.
    expect(sockets.all.map((s) => s.url)).toEqual([urlOf(STUDIO_NAME)]);
    for (const socket of sockets.all) {
      socket.open();
      socket.receive({ type: "welcome", device: "iPhone" });
    }
    await settle();
    for (const socket of sockets.all) {
      expect(socket.commands().map((c) => c.type)).toEqual(["hello", "register_activity"]);
      socket.receive({ type: "ack", req: socket.commandsOf("register_activity")[0]?.req, message: "Activity registered" });
    }
    await settle();
    expect(sockets.all.every((s) => s.closed)).toBe(true);
    // Anything else the Fleet says meanwhile hands nothing over again.
    await fleet.rename(STUDIO, "Studio");
    await settle();
    expect(sockets.all).toHaveLength(1);
    live.stop();
  });

  it("a hand-over that fails is not tried again in the background for the same token", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await background(r);
    const before = r.sockets.all.length;
    r.api.pushToken("cd34", "a");
    await settle();
    await r.advance(HAND_OVER_MS); // the Mac never answers
    await r.fleet.rename(STUDIO, "Studio");
    await settle();
    expect(r.sockets.all.length).toBe(before + 1);
  });

  it("unpairing a Mac stops a hand-over to it that is under way: no register_activity can follow the goodbye", async () => {
    const r = await rig();
    await background(r);
    const before = r.sockets.all.length;
    r.api.pushToken("cd34", "a");
    await settle();
    const studio = r.sockets.all.slice(before).find((s) => s.url === urlOf(STUDIO_NAME));
    await r.fleet.unpair(STUDIO);
    await settle();
    expect(studio?.closed).toBe(true);
    studio?.open();
    studio?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    expect(studio?.commandsOf("register_activity")).toEqual([]);
  });

  it("nothing is handed over with the switch off, or for a token that is gone", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.api.pushToken("cd34", "a");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await background(r);
    const before = r.sockets.all.length;
    r.api.pushToken(null, "a");
    await settle();
    expect(r.sockets.all.length).toBe(before);
    await r.live.setEnabled(false);
    r.api.pushToken("ef56", "b");
    await settle();
    expect(r.sockets.all.length).toBe(before);
  });
});
