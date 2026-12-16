// The Live Activity while the app runs: what the controller shows and how often it changes, the
// tokens each Mac is given, what the widget's App Group holds, the switch, the activity already
// there and Live Activities turned off in the phone's settings. Deny is in activity.deny.test.ts,
// and the app kept running for a background send in activity.background.test.ts. The model's own
// rules are in src/activityModel.test.ts, and when the activity starts, updates and ends in
// src/activityDrive.test.ts. The native module is a fake here (the rig is src/testing/liveRig.ts):
// the wrapper's own fallback is tested in modules/octet-live.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import type { ActivityState, WidgetEntry } from "../modules/octet-live";
import { DRIVE_GAP_MS } from "./activity";
import { REGISTER_RETRY_MS } from "./activityRegistrar";
import { COMMAND_CHARS, ENTRIES_BYTES, ENTRIES_LIMIT, IDLE_END_MS, NAME_CHARS } from "./activityModel";
import { A, B, MINI, MINI_CHANNEL, MINI_NAME, STUDIO, STUDIO_CHANNEL, STUDIO_NAME, approval, rig, type LiveRig } from "./testing/liveRig";
import { settle } from "./testing/async";
import { info } from "./testing/builders";
import { tokenKeyOf } from "./fleet";
import { loadSettings, saveSettings } from "./persist";

jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

beforeEach(async () => {
  await AsyncStorage.clear();
  for (const id of [STUDIO, MINI]) await SecureStore.deleteItemAsync(tokenKeyOf(id));
});

describe("the controller", () => {
  it("shows the lead with the hub's raw id and its Mac's channel id, as the hub's content state does", async () => {
    const r = await rig();
    await r.list(MINI_NAME, [info(B, { phase: "running" })]);
    await r.list(STUDIO_NAME, [info(A, { approvals: 2, approval: approval(4) })]);
    await r.advance(DRIVE_GAP_MS);
    const last = r.api.shown().at(-1);
    expect(last?.arg).toEqual({ kind: "approval", session: A, mac: STUDIO_CHANNEL, since: expect.any(Number), approvals: 2 });
    expect(Number.isInteger((last?.arg as ActivityState).since)).toBe(true);
    expect(r.api.of("start")).toHaveLength(1);
  });

  it("two_macs_with_the_same_session_id_stay_apart: an activity update", async () => {
    // Both Macs, on the one relay, list session A: the content state names whose it is.
    const r = await rig();
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    await r.list(MINI_NAME, [info(A, { approvals: 1, approval: approval(4) })]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.shown().at(-1)?.arg).toEqual(expect.objectContaining({ kind: "approval", session: A, mac: MINI_CHANNEL }));
    await r.list(MINI_NAME, [info(A, { phase: "running" })]);
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(5) })]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.shown().at(-1)?.arg).toEqual(expect.objectContaining({ kind: "approval", session: A, mac: STUDIO_CHANNEL }));
  });

  it("updates at most once a second, and the last one shows what is latest", async () => {
    const r = await rig();
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    expect(r.api.shown()).toHaveLength(1);
    for (let n = 1; n <= 5; n++) {
      await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: n, approval: approval(1) })]);
      await r.advance(100);
    }
    await r.advance(DRIVE_GAP_MS);
    const shown = r.api.shown();
    for (let i = 1; i < shown.length; i++) expect((shown[i]?.at ?? 0) - (shown[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(DRIVE_GAP_MS);
    expect(shown.length).toBeLessThanOrEqual(3);
    expect(shown.at(-1)?.arg).toMatchObject({ kind: "approval", approvals: 5 });
  });

  it("ends the activity five minutes after every session went idle", async () => {
    const r = await rig();
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    await r.list(STUDIO_NAME, [info(A, { phase: "idle" })]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.shown().at(-1)?.arg).toMatchObject({ kind: "done", session: A });
    expect(r.api.of("end")).toHaveLength(0);
    await r.advance(IDLE_END_MS);
    expect(r.api.of("end")).toHaveLength(1);
  });

  it("a start that fails (Live Activities off) is caught, and not tried again until something changes", async () => {
    const r = await rig();
    r.api.failStart = true;
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    await r.advance(10 * DRIVE_GAP_MS);
    expect(r.api.of("start")).toHaveLength(1);
  });

  it("does nothing in the background, and shows the state again in the foreground", async () => {
    const r = await rig();
    r.live.setForeground(false);
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    await r.advance(5 * DRIVE_GAP_MS);
    expect(r.api.shown()).toHaveLength(0);
    r.live.setForeground(true);
    await settle();
    expect(r.api.of("start")).toHaveLength(1);
  });

  it("does nothing at all where Live Activities are not supported", async () => {
    const r = await rig({ supported: false });
    await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: 1, approval: approval(1) })]);
    r.api.pushToStartToken("ab12");
    await r.advance(5 * DRIVE_GAP_MS);
    expect(r.api.calls).toEqual([]);
    expect(r.api.listening()).toBe(0);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([]);
  });
});

describe("registration: one Mac drives the Island", () => {
  it("only the owner (the first paired Mac, with no lead yet) is given the tokens, once each; every other Mac is told to forget them", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    r.api.pushToStartToken("ab12"); // ActivityKit may say the first one twice
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([expect.not.objectContaining({ token: expect.anything() })]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")[0]).toMatchObject({ start_token: "ab12" });
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toEqual([]);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toEqual([]);
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(1);
    await r.ack(STUDIO_NAME, "register_activity");
    await r.ack(MINI_NAME, "clear_activity");
    r.api.pushToStartToken("ab12");
    // An activity's token joins it; each registration states both.
    r.api.pushToken("cd34", "a");
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").map(({ token, start_token }) => ({ token, start_token }))).toEqual([
      { token: undefined, start_token: "ab12" },
      { token: "cd34", start_token: "ab12" },
    ]);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toEqual([]);
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(1);
  });

  it("a lead on another Mac moves the tokens there, and the old owner forgets them", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    r.api.pushToken("cd34", "a");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await r.ack(MINI_NAME, "clear_activity");
    await r.list(MINI_NAME, [info(B, { phase: "running" })]);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toEqual([expect.objectContaining({ token: "cd34", start_token: "ab12" })]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(1);
    expect((await loadSettings()).liveActivityMac).toBe(MINI);
    await r.ack(MINI_NAME, "register_activity");
    // And back: an approval on studio leads.
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(2) })]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).toMatchObject({ token: "cd34", start_token: "ab12" });
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(2);
  });

  it("the owner doesn't change in the background", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    await settle();
    r.live.setForeground(false);
    await r.list(MINI_NAME, [info(B, { phase: "running" })]);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toEqual([]);
    expect((await loadSettings()).liveActivityMac).not.toBe(MINI);
    r.live.setForeground(true);
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(1);
  });

  it("the owner is kept across launches, until a lead says otherwise", async () => {
    await saveSettings({ liveActivityMac: MINI });
    const r = await rig();
    r.api.pushToStartToken("ab12");
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(1);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(1);
  });

  it("a token that changes while the owner is out of reach goes to it on its next connection", async () => {
    const r = await rig();
    r.socketOf(STUDIO_NAME).drop();
    await settle();
    r.api.pushToStartToken("ab12");
    await settle();
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(0);
    await r.advance(60_000); // the link tries again
    await r.ready(STUDIO_NAME);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([expect.objectContaining({ start_token: "ab12" })]);
  });

  it("an old owner out of reach when the tokens moved is told to forget them on the next foreground", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    r.api.pushToken("cd34", "a");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await r.ack(MINI_NAME, "clear_activity");
    // Studio drops; then a lead on mini moves the tokens there while studio can't be told.
    r.socketOf(STUDIO_NAME).drop();
    await settle();
    await r.list(MINI_NAME, [info(B, { phase: "running" })]);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(1);
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toEqual([]);
    // The app leaves before studio is back, and comes to the front again.
    r.live.setForeground(false);
    r.fleet.setForeground(false);
    await settle();
    r.fleet.setForeground(true);
    r.live.setForeground(true);
    await settle();
    await r.ready(STUDIO_NAME);
    await r.ready(MINI_NAME);
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(1);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([]);
    // Refused (the hub was busy): it is told again at the next foreground, the link up all along.
    await r.list(MINI_NAME, [info(B, { phase: "running" })]);
    for (const c of r.socketOf(STUDIO_NAME).commandsOf("clear_activity")) {
      r.socketOf(STUDIO_NAME).receive({ type: "refused", req: c.req, code: "not_allowed", reason: "no" });
    }
    await settle();
    r.live.setForeground(false);
    r.live.setForeground(true);
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(2);
  });

  it(`a register or clear the hub refuses for now is tried once more, ${REGISTER_RETRY_MS / 1000} s on`, async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    await settle();
    const refuse = async (host: string, type: string, code: string) => {
      const c = r.socketOf(host).commandsOf(type).at(-1);
      r.socketOf(host).receive({ type: "refused", req: c?.req, code, reason: "Too many commands" });
      await settle();
    };
    await refuse(STUDIO_NAME, "register_activity", "rate_limited");
    await refuse(MINI_NAME, "clear_activity", "unavailable");
    await r.advance(REGISTER_RETRY_MS - 1);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(1);
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(1);
    await r.advance(1);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(2);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")[1]).toMatchObject({ start_token: "ab12" });
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(2);
    // Refused again: once is all, until something changes or the link comes back.
    await refuse(STUDIO_NAME, "register_activity", "rate_limited");
    await r.advance(2 * REGISTER_RETRY_MS); // short of the 25 s ping: the link stays the same
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(2);
    // A definite no is not tried again by itself.
    r.api.pushToken("cd34", "a");
    await settle();
    await refuse(STUDIO_NAME, "register_activity", "invalid");
    await r.advance(2 * REGISTER_RETRY_MS); // short of the 25 s ping: the link stays the same
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(3);
    // A retry that would say what is no longer wanted is not sent: the newest body goes instead.
    r.api.pushToken("ef56", "a");
    await settle();
    await refuse(STUDIO_NAME, "register_activity", "busy");
    r.api.pushToken("0a0b", "a");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await r.advance(REGISTER_RETRY_MS);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").map((c) => c.token)).toEqual([undefined, undefined, "cd34", "ef56", "0a0b"]);
  });

  it("an ended activity's token is taken back: only the push-to-start token is left", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.api.pushToStartToken("ab12");
    r.api.pushToken("cd34", "a");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    r.api.pushToken(null, "a");
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).toMatchObject({ start_token: "ab12" });
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).not.toHaveProperty("token");
  });
});

describe("the widget's App Group entries", () => {
  const entries = (r: LiveRig) => r.api.of("setEntries").at(-1)?.arg as Record<string, WidgetEntry> | undefined;

  it("names each waiting approval's session by channel id and raw id, cleaned, and the activity is shown again after each write", async () => {
    const r = await rig();
    const command = `echo start\n${"\n".repeat(12)}rm -rf / \u001b[31m${"x".repeat(400)}`;
    await r.list(STUDIO_NAME, [
      info(A, { workspace: `/w/${"n".repeat(120)}`, approvals: 1, approval: approval(3, command), last_activity: 10 }),
      info("303-1790000000", { phase: "running" }),
    ]);
    await r.list(MINI_NAME, [info(B, { approvals: 1, approval: approval(7, null, "Edit files"), last_activity: 20 })]);
    const got = entries(r);
    expect(Object.keys(got ?? {})).toEqual([`${MINI_CHANNEL}/${B}`, `${STUDIO_CHANNEL}/${A}`]);
    const studio = got?.[`${STUDIO_CHANNEL}/${A}`];
    expect(studio?.approval).toBe("3");
    expect(studio?.name.length).toBeLessThanOrEqual(NAME_CHARS);
    expect(studio?.name).toBe("n".repeat(NAME_CHARS));
    expect(studio?.command.length).toBeLessThanOrEqual(COMMAND_CHARS);
    expect(studio?.command).toContain("⋯ 12 blank lines ⋯");
    expect(studio?.command).not.toContain("\u001b");
    expect(got?.[`${MINI_CHANNEL}/${B}`]).toEqual({ name: B, command: "Edit files", approval: "7" });
    // Every write is followed by the activity being shown again, so the widget reads it anew.
    const writes = r.api.calls.map((c) => c.what);
    const lastWrite = writes.lastIndexOf("setEntries");
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.calls.slice(lastWrite + 1).some((c) => c.what === "update" || c.what === "start")).toBe(true);
  });

  it("keeps at most 64 entries, newest first, within 64 KiB", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    const many = Array.from({ length: 70 }, (_, i) =>
      info(`${1000 + i}-1790000000`, { approvals: 1, approval: approval(1, "😀".repeat(300)), workspace: `/w/${"é".repeat(90)}`, last_activity: i }),
    );
    await r.list(STUDIO_NAME, many);
    const got = entries(r) ?? {};
    const keys = Object.keys(got);
    expect(keys.length).toBeLessThanOrEqual(ENTRIES_LIMIT);
    expect(keys[0]).toBe(`${STUDIO_CHANNEL}/1069-1790000000`);
    expect(Buffer.byteLength(JSON.stringify(got), "utf8")).toBeLessThanOrEqual(ENTRIES_BYTES);
    for (const entry of Object.values(got)) for (const value of Object.values(entry)) expect(typeof value).toBe("string");
  });

  it("is rewritten when the approvals change, and an unpaired Mac's entries leave it", async () => {
    const r = await rig();
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(1) })]);
    await r.list(MINI_NAME, [info(B, { approvals: 1, approval: approval(2) })]);
    expect(Object.keys(entries(r) ?? {}).sort()).toEqual([`${MINI_CHANNEL}/${B}`, `${STUDIO_CHANNEL}/${A}`]);
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(5) })]);
    expect(entries(r)?.[`${STUDIO_CHANNEL}/${A}`]?.approval).toBe("5");
    await r.fleet.unpair(STUDIO);
    await settle();
    expect(Object.keys(entries(r) ?? {})).toEqual([`${MINI_CHANNEL}/${B}`]);
    await r.fleet.unpair(MINI);
    await settle();
    expect(entries(r)).toEqual({});
  });
});

describe("the switch", () => {
  it("is on by default", async () => {
    expect((await loadSettings()).liveActivity).toBe(true);
    const r = await rig();
    expect(r.live.enabled).toBe(true);
    expect(r.live.supported).toBe(true);
  });

  it("off: ends the activity, clears every Mac's tokens and the App Group, and registers nothing; on registers again", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: 1, approval: approval(1) })]);
    await r.ack(STUDIO_NAME, "register_activity");
    await r.ack(MINI_NAME, "clear_activity");
    expect(await r.live.setEnabled(false)).toBe(true);
    await settle();
    expect((await loadSettings()).liveActivity).toBe(false);
    expect(r.api.of("end")).toHaveLength(1);
    expect(r.api.of("setEntries").at(-1)?.arg).toEqual({});
    // Every Mac is told again, the owner and the others.
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(1);
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(2);
    const before = r.api.calls.length;
    r.api.pushToken("ef56", "a"); // an activity that lands while it is off is ended, not adopted
    await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: 2, approval: approval(1) })]);
    await r.advance(5 * DRIVE_GAP_MS);
    expect(r.api.calls.slice(before).map((c) => c.what)).toEqual(["end"]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(1);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(0);

    expect(await r.live.setEnabled(true)).toBe(true);
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).toMatchObject({ token: "ef56", start_token: "ab12" });
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(0);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.of("start").length + r.api.of("update").length).toBeGreaterThan(0);
  });

  it("off clears each Mac once, though ending the activity says its token is gone", async () => {
    const r = await rig();
    r.api.pushToken("ef56", "act-1");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    await r.ack(MINI_NAME, "clear_activity");
    // As on the phone: the end makes ActivityKit report the activity's token gone, at once.
    r.api.end = async () => {
      r.api.calls.push({ what: "end", at: r.clock.now() });
      r.api.pushToken(null, "act-1");
    };
    const studio = r.socketOf(STUDIO_NAME).commandsOf("clear_activity").length;
    const mini = r.socketOf(MINI_NAME).commandsOf("clear_activity").length;
    expect(await r.live.setEnabled(false)).toBe(true);
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(studio + 1);
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(mini + 1);
    expect(r.api.of("end")).toHaveLength(1);
  });

  it("off while a start is on its way: that activity is ended too", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    let finish = () => {};
    r.api.start = async (state) => {
      r.api.calls.push({ what: "start", at: r.clock.now(), arg: state });
      await new Promise<void>((resolve) => (finish = resolve));
    };
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    expect(r.api.of("start")).toHaveLength(1);
    await r.live.setEnabled(false);
    expect(r.api.of("end")).toHaveLength(1);
    finish();
    await settle();
    expect(r.api.of("end")).toHaveLength(2);
  });

  it("an activity the hub started that lands after the switch went off is ended", async () => {
    await saveSettings({ liveActivity: false });
    const r = await rig({ macs: [STUDIO_NAME] });
    r.api.pushToken("cd34", "hub-started");
    await settle();
    expect(r.api.of("end")).toHaveLength(1);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([]);
  });

  it("one that lands before the setting is read, with the switch off, is ended once it is read", async () => {
    await saveSettings({ liveActivity: false });
    const { api, live } = await rig({ macs: [STUDIO_NAME], launch: "cold" });
    api.pushToken("cd34", "hub-started");
    expect(api.of("end")).toHaveLength(0);
    await settle();
    expect(api.of("end")).toHaveLength(1);
    live.stop();
  });

  it("off from the start: nothing is shown or registered", async () => {
    await saveSettings({ liveActivity: false });
    const r = await rig();
    expect(r.live.enabled).toBe(false);
    r.api.pushToStartToken("ab12");
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    await r.advance(5 * DRIVE_GAP_MS);
    expect(r.api.shown()).toEqual([]);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toEqual([]);
  });
});

describe("the activity that is already there (one activity, two drivers)", () => {
  it("adopts a live activity while every session is idle: it is updated, then ended 5 minutes on", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await r.list(STUDIO_NAME, [info(A)]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.shown()).toEqual([]); // nothing runs or waits: the app starts nothing
    r.api.pushToken("cd34", "hub-started"); // the hub started one while the phone was away
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.of("start")).toEqual([]);
    expect(r.api.of("update")).toEqual([expect.objectContaining({ arg: expect.objectContaining({ kind: "done" }) })]);
    expect(r.api.of("end")).toEqual([]);
    await r.advance(IDLE_END_MS);
    expect(r.api.of("end")).toHaveLength(1);
  });

  it("an adopted activity is updated, not started again, when a turn starts", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.api.pushToken("cd34", "hub-started");
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.of("start")).toEqual([]);
    expect(r.api.of("update").at(-1)?.arg).toMatchObject({ kind: "running", session: A });
  });

  it("keeps each activity's token apart: an old activity's end leaves the live one's token registered", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    r.api.pushToStartToken("ab12");
    r.api.pushToken("cd34", "old");
    r.api.pushToken("ef56", "new");
    await settle();
    await r.ack(STUDIO_NAME, "register_activity");
    const before = r.socketOf(STUDIO_NAME).commandsOf("register_activity").length;
    r.api.pushToken(null, "old");
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(before);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).toMatchObject({ token: "ef56", start_token: "ab12" });
    // The live one ends: only the push-to-start token is left.
    r.api.pushToken(null, "new");
    await settle();
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).toEqual(expect.not.objectContaining({ token: expect.anything() }));
  });

  it("a null for an activity it never saw is ignored: the activity is still live, nothing counts as dismissed", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    expect(r.api.of("start")).toHaveLength(1);
    r.api.pushToken(null, "never-seen"); // one that had already ended when it was looked at
    await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: 1, approval: approval(1) })]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.of("start")).toHaveLength(1);
    expect(r.api.of("update").at(-1)?.arg).toMatchObject({ kind: "approval" });
    r.live.setForeground(false);
    r.live.setForeground(true);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.of("start")).toHaveLength(1);
  });

  it("an activity the user dismissed is not started again by coming back to the app, only by a change", async () => {
    const r = await rig({ macs: [STUDIO_NAME] });
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    expect(r.api.of("start")).toHaveLength(1);
    r.api.pushToken("cd34", "mine");
    await settle();
    r.api.pushToken(null, "mine"); // dismissed from the Lock Screen
    await r.advance(DRIVE_GAP_MS);
    r.live.setForeground(false);
    r.live.setForeground(true);
    await r.advance(5 * DRIVE_GAP_MS);
    expect(r.api.of("start")).toHaveLength(1);
    await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: 1, approval: approval(1) })]);
    await r.advance(DRIVE_GAP_MS);
    expect(r.api.of("start")).toHaveLength(2);
  });
});

describe("Live Activities turned off or on in the phone's settings", () => {
  it("off: every Mac forgets the tokens and the App Group empties, at the next foreground; on again: registered again", async () => {
    const r = await rig();
    r.api.pushToStartToken("ab12");
    await r.list(STUDIO_NAME, [info(A, { approvals: 1, approval: approval(1) })]);
    await r.ack(STUDIO_NAME, "register_activity");
    await r.ack(MINI_NAME, "clear_activity");
    r.live.setForeground(false);
    r.api.supported = false;
    r.live.setForeground(true);
    await settle();
    expect(r.live.supported).toBe(false);
    expect(r.socketOf(STUDIO_NAME).commandsOf("clear_activity")).toHaveLength(1);
    expect(r.socketOf(MINI_NAME).commandsOf("clear_activity")).toHaveLength(2);
    expect(r.api.of("setEntries").at(-1)?.arg).toEqual({});
    r.api.pushToken("cd34", "x");
    await r.list(STUDIO_NAME, [info(A, { phase: "running", approvals: 2, approval: approval(1) })]);
    await r.advance(5 * DRIVE_GAP_MS);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity")).toHaveLength(1);
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(0);
    expect(r.api.shown().filter((c) => (c.arg as ActivityState).approvals === 2)).toEqual([]);

    r.live.setForeground(false);
    r.api.supported = true;
    r.live.setForeground(true);
    await settle();
    expect(r.live.supported).toBe(true);
    expect(r.socketOf(STUDIO_NAME).commandsOf("register_activity").at(-1)).toMatchObject({ token: "cd34", start_token: "ab12" });
    expect(r.socketOf(MINI_NAME).commandsOf("register_activity")).toHaveLength(0);
    expect(Object.keys((r.api.of("setEntries").at(-1)?.arg ?? {}) as object)).toEqual([`${STUDIO_CHANNEL}/${A}`]);
  });

  it("supported only from a later foreground: it starts following then", async () => {
    const r = await rig({ macs: [STUDIO_NAME], supported: false });
    expect(r.api.listening()).toBe(0);
    r.live.setForeground(false);
    r.api.supported = true;
    r.live.setForeground(true);
    await settle();
    expect(r.api.listening()).toBe(3);
    await r.list(STUDIO_NAME, [info(A, { phase: "running" })]);
    expect(r.api.of("start")).toHaveLength(1);
  });
});
