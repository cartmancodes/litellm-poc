// Route: app/session/[id].tsx
// The Conversation's approvals, its composer and its controls.
import { act, fireEvent } from "@testing-library/react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { router } from "expo-router";
import { screen } from "expo-router/testing-library";
import { Platform, StyleSheet } from "react-native";

import { closeDrawer, openDrawer } from "../drawer";
import { saveSettings } from "../persist";
import type { SessionInfo } from "../protocol";
import { octetStore } from "../store";
import { k, sessionPath } from "../testing/keys";
import { resetTextSize } from "../testing/textSizeRig";
import { info } from "../testing/builders";
import { pairedStorage } from "../testing/screenRig";
import { running, launch, feed, ev, subscribed, stateFrame, openInfo, open, type Rig } from "../testing/sessionScreenRig";
import { keyboardBehavior } from "../testing/ui";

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
  resetTextSize();
});
afterEach(() => {
  closeDrawer();
  jest.restoreAllMocks();
});

describe("the Session screen", () => {
  describe("approvals, the composer and the controls", () => {
    const approvalEvent = (id: number, action: string) =>
      ev({ type: "approval", data: { id, detail: `full ${id}`, summary: { action, command: "make test", files: [], cwd: "/w", scope: "once" } } });
    const lastCommand = (rig: Rig, type: string) => rig.sockets.last.commandsOf(type).at(-1);
    // renderRouter runs on fake timers.
    const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

    it("a live session has the prompt line and the key bar; idle, End is in Session info; running, esc cancels", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
      expect(screen.getByLabelText("Message")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel (esc)" }).props.accessibilityState?.disabled).toBe(true);
      await openInfo();
      expect(screen.getByRole("button", { name: "End session" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Close" }));
      await feed(rig, stateFrame({ phase: "running", queued: 2 }));
      expect(screen.getByRole("button", { name: "Cancel (esc)" }).props.accessibilityState?.disabled).toBe(false);
      expect(screen.getByRole("button", { name: "Queue (⏎)" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Cancel (esc)" }));
      expect(lastCommand(rig, "cancel")).toMatchObject({ session: "a" });
    });

    it("pads the prompt line over the keyboard on Android too, whose edge-to-edge window does not shrink for it", async () => {
      jest.replaceProperty(Platform, "OS", "android");
      const rig = await launch([info("a", { phase: "idle" })]);
      expect(await keyboardBehavior(() => open(rig, "a"))).toBe("padding");
    });

    it("ends the session from Session info over the wire, after asking", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
      await openInfo();
      await fireEvent.press(screen.getByRole("button", { name: "End session" }));
      expect(rig.sockets.last.commandsOf("end")).toEqual([]);
      await fireEvent.press(screen.getByRole("button", { name: "Yes, end it" }));
      expect(lastCommand(rig, "end")).toMatchObject({ session: "a" });
    });

    it("keys_follow_state_and_never_double_send: esc with an approval waiting denies exactly the front one, once", async () => {
      await saveSettings({ faceId: false });
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), approvalEvent(1, "Run tests"), approvalEvent(2, "Edit config"));
      await wait(450);
      await fireEvent.press(screen.getByRole("button", { name: "Deny (esc)" }));
      await fireEvent.press(screen.getByRole("button", { name: "Deny (esc)" }));
      await act(async () => {});
      expect(rig.sockets.last.commandsOf("answer")).toEqual([expect.objectContaining({ session: "a", approval: 1, allow: false })]);
      await feed(rig, { type: "ack", req: lastCommand(rig, "answer")?.req, message: "ok" });
      expect(screen.getByText("Edit config")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Deny (esc)" }));
      await act(async () => {});
      expect(rig.sockets.last.commandsOf("answer")).toHaveLength(1); // the next one arms first
    });

    it("text sent while an approval waits denies it, then goes as a prompt after the deny's ack", async () => {
      await saveSettings({ faceId: false });
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), approvalEvent(1, "Run tests"));
      await wait(450);
      await fireEvent.changeText(screen.getByLabelText("Message"), "use the staging config");
      await fireEvent(screen.getByLabelText("Message"), "submitEditing");
      await act(async () => {});
      const answer = lastCommand(rig, "answer");
      expect(answer).toMatchObject({ approval: 1, allow: false });
      expect(rig.sockets.last.commandsOf("prompt")).toEqual([]);
      await feed(rig, { type: "ack", req: answer?.req, message: "ok" });
      expect(lastCommand(rig, "prompt")).toMatchObject({ session: "a", text: "use the staging config" });
    });

    it("sends a prompt over the wire and clears the box when the Mac acks", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
      await fireEvent.changeText(screen.getByLabelText("Message"), "fix the hub");
      await fireEvent.press(screen.getByRole("button", { name: "Send (⏎)" }));
      const sent = lastCommand(rig, "prompt");
      expect(sent).toMatchObject({ session: "a", text: "fix the hub" });
      expect(screen.getByLabelText("Message").props.value).toBe("fix the hub");
      await feed(rig, { type: "ack", req: sent?.req, message: "sent" });
      expect(screen.getByLabelText("Message").props.value).toBe("");
    });

    describe("a session that ended on a question", () => {
      const asking = (extra: Partial<SessionInfo> = {}) => info("a", { phase: "idle", question: true, ...extra });
      const field = () => screen.getByLabelText("Message");

      it("asks for an answer in the prompt's placeholder, and says the usual words otherwise", async () => {
        const rig = await launch([asking()]);
        await open(rig, "a");
        await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
        expect(field().props.placeholder).toBe("Answer, or describe a change");
        await feed(rig, { type: "sessions", sessions: [info("a", { phase: "idle" })] });
        expect(field().props.placeholder).toBe("Ask, describe a change, or /help");
      });

      it("a running turn or an approval keeps its own placeholder", async () => {
        const rig = await launch([asking({ phase: "running" })]);
        await open(rig, "a");
        await feed(rig, subscribed(), stateFrame({ phase: "running" }));
        expect(field().props.placeholder).toBe("Working… esc cancels");
      });

      it("clears locally once the user sends anything, though the Mac's row still says question, until a row without it", async () => {
        const rig = await launch([asking()]);
        await open(rig, "a");
        await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
        await fireEvent.changeText(field(), "yes, go ahead");
        await fireEvent.press(screen.getByRole("button", { name: "Send (⏎)" }));
        expect(field().props.placeholder).toBe("Answer, or describe a change"); // not before the Mac takes it
        await feed(rig, { type: "ack", req: lastCommand(rig, "prompt")?.req, message: "sent" });
        expect(field().props.placeholder).toBe("Ask, describe a change, or /help");
        // A row from before the Mac saw the answer still says question: the phone does not ask again.
        await feed(rig, { type: "sessions", sessions: [asking({ last_activity: 9 })] });
        expect(field().props.placeholder).toBe("Ask, describe a change, or /help");
        // The Mac caught up; the next question is a new one.
        await feed(rig, { type: "sessions", sessions: [info("a", { phase: "idle" })] });
        await feed(rig, { type: "sessions", sessions: [asking({ last_activity: 12 })] });
        expect(field().props.placeholder).toBe("Answer, or describe a change");
      });

      it("a prompt the Mac refuses leaves the question", async () => {
        const rig = await launch([asking()]);
        await open(rig, "a");
        await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
        await fireEvent.changeText(field(), "yes");
        await fireEvent.press(screen.getByRole("button", { name: "Send (⏎)" }));
        await feed(rig, { type: "refused", req: lastCommand(rig, "prompt")?.req, code: "invalid", reason: "No" });
        expect(field().props.placeholder).toBe("Answer, or describe a change");
      });

      it("Reply from the Inbox focuses the prompt when the conversation opens", async () => {
        const rig = await launch([asking()]);
        await fireEvent.press(screen.getByRole("button", { name: "Reply to a" }));
        await screen.findByTestId("transcript");
        await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
        expect(field().props.autoFocus).toBe(true);
        expect(octetStore.getState().replyTo).toBeNull(); // used
      });

      it("a plain open does not focus the prompt", async () => {
        const rig = await launch([asking()]);
        await open(rig, "a");
        await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
        expect(field().props.autoFocus).toBeFalsy();
      });
    });

    it("shows an approval, answers it over the wire, and drops one closed elsewhere", async () => {
      await saveSettings({ faceId: false });
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), approvalEvent(1, "Run tests"), approvalEvent(2, "Edit config"));
      expect(screen.getByText("Run tests")).toBeTruthy();
      expect(screen.getByText("make test")).toBeTruthy();
      await wait(450);
      await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
      await act(async () => {});
      const answer = lastCommand(rig, "answer");
      expect(answer).toMatchObject({ session: "a", approval: 1, allow: true });
      await feed(rig, { type: "ack", req: answer?.req, message: "ok" });
      expect(screen.getByText("Edit config")).toBeTruthy();
      await feed(rig, ev({ type: "approval_closed", data: 2 }));
      expect(screen.queryByText("Edit config")).toBeNull();
      expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    });

    it("hides the composer, the controls and the approvals once the session has ended", async () => {
      const rig = await launch([info("a", { phase: "idle" }), running("b")]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), approvalEvent(1, "Run tests"));
      expect(screen.getByText("Run tests")).toBeTruthy();
      await feed(rig, { type: "sessions", sessions: [running("b")] });
      expect(screen.getByText("This session ended")).toBeTruthy();
      expect(screen.queryByLabelText("Message")).toBeNull();
      expect(screen.queryByRole("button", { name: "Cancel (esc)" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Allow (y)" })).toBeNull();
      expect(screen.queryByText("Run tests")).toBeNull();
      expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
      // An ended session takes no commands: no ▾ menu, so no End; ⋯ is still Usage.
      expect(screen.getByRole("button", { name: "Usage" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "End session" })).toBeNull();
    });

    const titled = (name = "a") => screen.getByRole("button", { name: new RegExp(`^${name}, `) });

    it("changes the mode over the wire, and the catalog moves the current mark", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      const catalog = (current_mode: string) => ({
        type: "catalog",
        session: "a",
        catalog: { modes: ["ask", "auto"], current_mode, models: [], current: null },
      });
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), catalog("ask"));
      await fireEvent.press(titled());
      await fireEvent.press(screen.getByRole("tab", { name: "auto" }));
      await act(async () => {});
      const sent = lastCommand(rig, "set_mode");
      expect(sent).toMatchObject({ session: "a", mode: "auto" });
      await feed(rig, { type: "ack", req: sent?.req, message: "ok" });
      await feed(rig, catalog("auto"));
      expect(screen.getByRole("tab", { name: "auto" }).props.accessibilityState.selected).toBe(true);
      expect(titled().props.accessibilityLabel).toBe("a, auto");
      await fireEvent.press(screen.getByTestId("menu-scrim"));
      expect(screen.queryByTestId("menu")).toBeNull();
      // An ended session takes no commands: the menu goes with the controls.
      await feed(rig, { type: "sessions", sessions: [] });
      await fireEvent.press(titled());
      expect(screen.queryByTestId("menu")).toBeNull();
    });

    it("an approval that comes while the menu is open is pointed out there", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), {
        type: "catalog",
        session: "a",
        catalog: { modes: ["ask", "auto"], current_mode: "ask", models: [], current: null },
      });
      await fireEvent.press(titled());
      expect(screen.queryByText("An approval is waiting \u2014 close this to answer it.")).toBeNull();
      await feed(rig, approvalEvent(1, "Run tests"));
      expect(screen.getByText("An approval is waiting \u2014 close this to answer it.")).toBeTruthy();
    });

    it("an approval that came under the menu arms 400 ms after the menu closes", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), {
        type: "catalog",
        session: "a",
        catalog: { modes: ["ask", "auto"], current_mode: "ask", models: [], current: null },
      });
      await fireEvent.press(titled());
      await feed(rig, approvalEvent(1, "Run tests"));
      await wait(1_000);
      await fireEvent.press(screen.getByTestId("menu-scrim"));
      const deny = () => screen.getByRole("button", { name: "Deny" });
      expect(deny().props.accessibilityState?.disabled).toBe(true);
      await wait(400);
      expect(deny().props.accessibilityState?.disabled).toBe(false);
    });

    it("an approval under the drawer: a tap that closes the drawer answers nothing, and it arms 400 ms later", async () => {
      await saveSettings({ faceId: false });
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), approvalEvent(1, "Run tests"));
      await wait(450);
      const hid = { hidden: true } as const; // the drawer is modal: what is under it is hidden from queries
      const off = (name: string) => screen.getByRole("button", { name, ...hid }).props.accessibilityState?.disabled === true;
      expect(off("Allow")).toBe(false);
      await act(async () => openDrawer());
      expect(off("Allow")).toBe(true);
      await fireEvent.press(screen.getByRole("button", { name: "Allow", ...hid }));
      await fireEvent.press(screen.getByRole("button", { name: "Close menu" }));
      expect(off("Allow")).toBe(true);
      await fireEvent.press(screen.getByRole("button", { name: "Allow", ...hid }));
      await fireEvent.press(screen.getByRole("button", { name: "Deny", ...hid }));
      await act(async () => {});
      expect(rig.sockets.last.commandsOf("answer")).toEqual([]);
      await wait(400);
      expect(off("Allow")).toBe(false);
    });

    it("an approval out of sight behind another screen arms again 400 ms after coming back", async () => {
      await saveSettings({ faceId: false });
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), approvalEvent(1, "Run tests"));
      await wait(450);
      const off = (name: string) => screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;
      expect(off("Allow")).toBe(false);
      await act(async () => router.push("/settings"));
      await wait(1_000);
      await act(async () => router.back());
      expect(rig.view.getPathname()).toBe(`/session/${k("a")}`);
      expect(off("Allow")).toBe(true);
      expect(off("Deny")).toBe(true);
      await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
      await act(async () => {});
      expect(rig.sockets.last.commandsOf("answer")).toEqual([]);
      await wait(399);
      expect(off("Allow")).toBe(true);
      await wait(1);
      expect(off("Allow")).toBe(false);
    });

    it("has none of them for a session that is gone", async () => {
      await launch([running("a")], sessionPath("zzz"));
      expect(await screen.findByText("This session isn't running anymore")).toBeTruthy();
      expect(screen.queryByLabelText("Message")).toBeNull();
    });

    describe("while the Mac can't be reached", () => {
      const KEYS = ["Allow", "Deny", "Allow (y)", "Deny (n)", "Deny (esc)"];
      const isOff = (name: string) =>
        screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;

      it("greys the transcript, says it is waiting, and takes no command, then comes back", async () => {
        const rig = await launch([info("a", { phase: "idle" })]);
        await open(rig, "a");
        await feed(
          rig,
          subscribed(),
          stateFrame({ phase: "idle" }),
          ev({ type: "user", data: "Fix the hub" }),
          approvalEvent(1, "Run tests"),
          { type: "catalog", session: "a", catalog: { modes: ["ask", "auto"], current_mode: "ask", models: [], current: null } },
        );
        await wait(450);
        await fireEvent.changeText(screen.getByLabelText("Message"), "half a thought");
        expect(screen.queryByText("Waiting for your Mac…")).toBeNull();
        expect(StyleSheet.flatten(screen.getByTestId("transcript-area").props.style).opacity ?? 1).toBe(1);
        await act(async () => {
          rig.sockets.last.drop();
        });
        // The last state, greyed, under a one-line note; nothing unmounted.
        expect(screen.getByText("Waiting for your Mac…")).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByTestId("transcript-area").props.style).opacity).toBe(0.6);
        expect(screen.getByText("Fix the hub")).toBeTruthy();
        expect(screen.getByText("Run tests")).toBeTruthy();
        for (const name of KEYS) expect(isOff(name)).toBe(true);
        await fireEvent(screen.getByLabelText("Message"), "submitEditing");
        await fireEvent.press(screen.getByRole("button", { name: "Deny" }));
        await fireEvent.press(screen.getByRole("button", { name: "Deny (esc)" }));
        // A brief `connecting` keeps the typed words.
        await act(async () => {
          rig.clock.advance(500);
        });
        expect(screen.getByText("Connecting to your Mac…")).toBeTruthy();
        expect(screen.getByLabelText("Message").props.value).toBe("half a thought");
        await act(async () => {
          rig.sockets.last.open();
          rig.sockets.last.receive({ type: "welcome", device: "iPhone" });
          rig.clock.advance(50);
        });
        expect(screen.queryByText("Waiting for your Mac…")).toBeNull();
        expect(screen.getByLabelText("Message").props.value).toBe("half a thought");
        // The approval arms 400 ms after the link is back, as after it first came.
        expect(isOff("Deny")).toBe(true);
        await wait(400);
        for (const name of KEYS) expect(isOff(name)).toBe(false);
        expect(rig.sockets.all.flatMap((s) => s.commandsOf("prompt").concat(s.commandsOf("answer")))).toEqual([]);
      });

      it("sends no Allow when the link went down while Face ID was up", async () => {
        await saveSettings({ faceId: true });
        let pass: () => void = () => {};
        jest.mocked(LocalAuthentication.authenticateAsync).mockImplementationOnce(
          () => new Promise((resolve) => void (pass = () => resolve({ success: true }))),
        );
        const rig = await launch([running("a")]);
        await open(rig, "a");
        await feed(rig, subscribed(), approvalEvent(1, "Run tests"));
        await wait(450);
        await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
        await act(async () => {});
        await act(async () => {
          rig.sockets.last.drop();
          rig.clock.advance(500);
          rig.sockets.last.open();
        });
        await act(async () => pass());
        expect(rig.sockets.all.flatMap((s) => s.commandsOf("answer"))).toEqual([]);
      });
    });

    it("sends no Allow when the session ended while Face ID was up", async () => {
      await saveSettings({ faceId: true });
      let pass: () => void = () => {};
      jest.mocked(LocalAuthentication.authenticateAsync).mockImplementationOnce(
        () => new Promise((resolve) => void (pass = () => resolve({ success: true }))),
      );
      const rig = await launch([running("a"), running("b")]);
      await open(rig, "a");
      await feed(rig, subscribed(), approvalEvent(1, "Run tests"));
      await wait(450);
      await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
      await act(async () => {});
      await feed(rig, { type: "sessions", sessions: [running("b")] });
      expect(screen.getByText("This session ended")).toBeTruthy();
      await act(async () => pass());
      expect(rig.sockets.last.commandsOf("answer")).toEqual([]);
    });
  });
});
