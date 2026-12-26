// Route: app/session/[id].tsx
// A session's draft: the words in its prompt that were not sent outlive leaving the conversation
// and the app being closed, and go when they are sent or the session ends (src/drafts.ts).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent } from "@testing-library/react-native";
import { router } from "expo-router";
import { screen } from "expo-router/testing-library";

import { DRAFTS_KEY, forgetDrafts } from "../drafts";
import { octetStore } from "../store";
import { info } from "../testing/builders";
import { pairedStorage } from "../testing/screenRig";
import { launch, feed, subscribed, stateFrame, open, type Rig } from "../testing/sessionScreenRig";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { version: "4.5.6" } },
}));

jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false, canAskAgain: false, status: "denied" }, jest.fn()],
}));

beforeEach(async () => {
  await pairedStorage();
  forgetDrafts();
});
afterEach(() => jest.restoreAllMocks());

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const message = () => screen.getByLabelText("Message");
const type = async (text: string) => {
  await fireEvent.changeText(message(), text);
  await wait(1_000); // past the save's pause
};
const saved = async (): Promise<string> => (await AsyncStorage.getItem(DRAFTS_KEY)) ?? "";

/** The app is closed and opened again: the screens go, and so does everything held in memory. */
async function relaunch(list = [info("a", { phase: "idle" })]): Promise<Rig> {
  await act(async () => screen.unmount());
  // The store emptied first: a reset is an unpairing to the drafts, and one before they are read
  // keeps the read from bringing them back. A new launch has a new store, and nothing unpaired.
  octetStore.getState().reset();
  forgetDrafts();
  const again = await launch(list);
  await open(again, "a");
  await feed(again, subscribed(), stateFrame({ phase: "idle" }));
  return again;
}

describe("a session's draft", () => {
  it("is in the prompt again after leaving the conversation and coming back", async () => {
    const rig = await launch([info("a", { phase: "idle" })]);
    await open(rig, "a");
    await type("half a thought");
    await act(async () => router.back());
    await open(rig, "a");
    expect(message().props.value).toBe("half a thought");
  });

  it("is in the prompt again after the app is closed and opened again", async () => {
    const rig = await launch([info("a", { phase: "idle" })]);
    await open(rig, "a");
    await type("half a thought");
    await relaunch();
    expect(message().props.value).toBe("half a thought");
  });

  it("goes once it is sent: the next launch has an empty prompt", async () => {
    const rig = await launch([info("a", { phase: "idle" })]);
    await open(rig, "a");
    await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
    await type("ship it");
    await fireEvent.press(screen.getByRole("button", { name: "Send (⏎)" }));
    const sent = rig.sockets.last.commandsOf("prompt").at(-1);
    await feed(rig, { type: "ack", req: sent?.req, message: "sent" });
    await wait(1_000);
    expect(await saved()).not.toContain("ship it");
    await relaunch();
    expect(message().props.value).toBe("");
  });

  it("goes when the session ends, and is kept only on this phone", async () => {
    const rig = await launch([info("a", { phase: "idle" }), info("b")]);
    await open(rig, "a");
    await type("for a only");
    expect(await saved()).toContain("for a only");
    await feed(rig, { type: "sessions", sessions: [info("b")] });
    await wait(1_000);
    expect(await saved()).not.toContain("for a only");
    expect(rig.sockets.last.commandsOf("prompt")).toEqual([]);
  });
});
