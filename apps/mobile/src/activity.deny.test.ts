// Deny from the Island: which Mac and session a tap reaches, and what Deny takes. The native module
// is a fake here (the rig is src/testing/liveRig.ts): the wrapper's own fallback is tested in
// modules/octet-live.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { channelOf } from "./testing/fakes";
import { A, B, MINI, MINI_CHANNEL, MINI_NAME, RELAY, STUDIO, STUDIO_CHANNEL, STUDIO_NAME, approval, rig, tap, urlOf } from "./testing/liveRig";
import { settle } from "./testing/async";
import { info } from "./testing/builders";
import { HAND_OVER_MS, tokenKeyOf } from "./fleet";

jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

beforeEach(async () => {
  await AsyncStorage.clear();
  for (const id of [STUDIO, MINI]) await SecureStore.deleteItemAsync(tokenKeyOf(id));
});

describe("Deny from the Island", () => {
  it("deny_goes_to_the_mac_whose_channel_the_activity_named", async () => {
    // Studio is the first Mac paired, the one a Deny went to while both shared the relay's host.
    const r = await rig();
    await r.list(MINI_NAME, [info(B, { approvals: 1, approval: approval(3) })]);
    r.api.deny(tap({ mac: MINI_CHANNEL, session: B, approval: "3" }));
    r.api.deny(tap({ mac: MINI_CHANNEL, session: B, approval: "3" }));
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toEqual([expect.objectContaining({ session: B, approval: 3, allow: false })]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toEqual([]);
  });

  it("two_macs_with_the_same_session_id_stay_apart: Deny", async () => {
    const r = await rig();
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(3) })]);
    await r.list(MINI_NAME, [info(A, { approvals: 1, approval: approval(3) })]);
    r.api.deny(tap({ mac: MINI_CHANNEL, session: A, approval: "3" }));
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toEqual([expect.objectContaining({ session: A, approval: 3, allow: false })]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toEqual([]);
    // The same session and approval on the other Mac is its own Deny, not a repeat.
    r.api.deny(tap({ mac: STUDIO_CHANNEL, session: A, approval: "3" }));
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toEqual([expect.objectContaining({ session: A, approval: 3, allow: false })]);
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toHaveLength(1);
  });

  it("sends nothing for an unknown channel, none, a hostname, a bad session or a bad approval id", async () => {
    const r = await rig();
    for (const event of [
      { mac: channelOf("evil"), session: A, approval: "3" },
      { mac: "", session: A, approval: "3" },
      { mac: RELAY, session: A, approval: "3" },
      { mac: STUDIO_CHANNEL, session: "../settings", approval: "3" },
      { mac: STUDIO_CHANNEL, session: A, approval: "3x" },
      { mac: STUDIO_CHANNEL, session: A, approval: "-1" },
      { mac: STUDIO_CHANNEL, session: A, approval: "99999999999999999999" },
    ]) {
      r.api.deny(tap(event));
    }
    await settle();
    for (const host of [STUDIO_NAME, MINI_NAME]) expect(r.socketOf(host).commandsOf("answer")).toEqual([]);
  });

  it("an_activity_left_from_a_hostname_pairing_names_no_mac", async () => {
    // An activity from before the relay named its Mac by the host it was published at, or by none:
    // its Deny reaches no Mac, not even the only one paired, whose session does wait.
    const r = await rig({ macs: [STUDIO_NAME] });
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(4) })]);
    r.api.deny(tap({ mac: "studio.tail1234.ts.net", session: A, approval: "4" }));
    r.api.deny(tap({ mac: "", session: A, approval: "4" }));
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toEqual([]);
  });

  it("a Deny handed over before the pairings are read is answered once they are", async () => {
    const { sockets, fleet, api, live } = await rig({ macs: [STUDIO_NAME], launch: "front" }); // the app is opened
    api.deny(tap({ mac: STUDIO_CHANNEL, session: A, approval: "6" })); // a tap made while the app was closed
    await fleet.init();
    await settle();
    const socket = sockets.last;
    socket.open();
    socket.receive({ type: "welcome", device: "iPhone" });
    await settle();
    expect(socket.commandsOf("answer")).toEqual([expect.objectContaining({ session: A, approval: 6, allow: false })]);
    live.stop();
  });

  it("a Deny in the background goes at once, over a background connection to its Mac: hello background, the answer, closed", async () => {
    const r = await rig();
    r.fleet.setForeground(false);
    r.live.setForeground(false);
    await settle();
    const before = r.sockets.all.length;
    r.api.deny(tap({ mac: MINI_CHANNEL, session: A, approval: "5" }));
    r.api.deny(tap({ mac: MINI_CHANNEL, session: A, approval: "5" })); // once
    await settle();
    const opened = r.sockets.all.slice(before);
    expect(opened.map((s) => s.url)).toEqual([urlOf(MINI_NAME)]);
    const [mini] = opened;
    mini?.open();
    mini?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    expect(mini?.commands().map((c) => c.type)).toEqual(["hello", "answer"]);
    expect(mini?.commandsOf("hello")[0]).toMatchObject({ background: true });
    expect(mini?.commandsOf("answer")[0]).toMatchObject({ session: A, approval: 5, allow: false });
    mini?.receive({ type: "ack", req: mini.commandsOf("answer")[0]?.req, message: "answered" });
    await settle();
    expect(mini?.closed).toBe(true);
    // Answered: nothing is held for the foreground.
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    await r.ready(MINI_NAME);
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toEqual([]);
  });

  it("a background Deny the Mac doesn't answer within 10 s is held, and sent over the link back in the foreground", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.fleet.setForeground(false);
    r.live.setForeground(false);
    await settle();
    r.api.deny(tap({ mac: STUDIO_CHANNEL, session: A, approval: "5" }));
    await settle();
    await r.advance(HAND_OVER_MS);
    expect(r.sockets.all.at(-1)?.closed).toBe(true);
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    await r.ready(STUDIO_NAME);
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toEqual([expect.objectContaining({ session: A, approval: 5, allow: false })]);
  });

  it("a background Deny the Mac refuses is not sent again", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.fleet.setForeground(false);
    r.live.setForeground(false);
    await settle();
    const before = r.sockets.all.length;
    r.api.deny(tap({ mac: STUDIO_CHANNEL, session: A, approval: "5" }));
    await settle();
    const [studio] = r.sockets.all.slice(before);
    studio?.open();
    studio?.receive({ type: "welcome", device: "iPhone" });
    await settle();
    studio?.receive({ type: "refused", req: studio.commandsOf("answer")[0]?.req, code: "invalid", reason: "No such approval" });
    await settle();
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    await r.ready(STUDIO_NAME);
    const answers = r.sockets.all.filter((s) => s.url === urlOf(STUDIO_NAME)).flatMap((s) => s.commandsOf("answer"));
    expect(answers).toEqual([expect.objectContaining({ session: A, approval: 5, allow: false })]);
  });

  it("a Deny while the Mac is out of reach goes on its next connection", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.socketOf(STUDIO_NAME).drop();
    await settle();
    r.api.deny(tap({ mac: STUDIO_CHANNEL, session: A, approval: "4" }));
    await settle();
    await r.advance(60_000);
    await r.ready(STUDIO_NAME);
    expect(r.socketOf(STUDIO_NAME).commandsOf("answer")).toEqual([expect.objectContaining({ session: A, approval: 4, allow: false })]);
  });
});

describe("what Deny takes", () => {
  it("a Deny names its Mac by the channel id exactly: in another case it names none", async () => {
    const r = await rig();
    await r.list(MINI_NAME, [info(A, { approvals: 1, approval: approval(3) })]);
    r.api.deny(tap({ mac: MINI_CHANNEL.toUpperCase(), session: A, approval: "3" }));
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toEqual([]);
    r.api.deny(tap({ mac: MINI_CHANNEL, session: A, approval: "3" }));
    r.api.deny(tap({ mac: MINI_CHANNEL, session: A, approval: "3" }));
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("answer")).toHaveLength(1);
  });
});
