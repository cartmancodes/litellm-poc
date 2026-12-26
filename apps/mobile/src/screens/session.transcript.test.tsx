// Route: app/session/[id].tsx
// The Conversation's transcript: what it draws as the session streams, how it follows the output,
// its mascot, its header and transcript header, the Task strip and the session's states.
import { act, fireEvent, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { screen } from "expo-router/testing-library";
import { Platform, ScrollView, StyleSheet } from "react-native";

import { DRAWER_MS } from "../components/Drawer";
import { closeDrawer, openDrawer } from "../drawer";
import { saveSettings } from "../persist";
import * as words from "../conversationWords";
import * as cardWords from "../inbox";
import { octetStore } from "../store";
import { applyM, k, sessionPath } from "../testing/keys";
import { resetTextSize } from "../testing/textSizeRig";
import { info } from "../testing/builders";
import { pairedStorage } from "../testing/screenRig";
import { dark, light } from "../theme";
import { running, launch, feed, ev, subscribed, other, tool, stateFrame, open, color, pressHandler } from "../testing/sessionScreenRig";

/** The monospace face by its name on this platform: `npm test` runs these tests as iOS and as Android. */
const MONO_FACE = Platform.OS === "ios" ? "Menlo" : "monospace";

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
  it("streams the session while shown, and stops when the user leaves", async () => {
    const rig = await launch([running("a")]);
    await open(rig, "a");
    expect(rig.sockets.last.commandsOf("subscribe")).toEqual([expect.objectContaining({ session: "a" })]);
    expect(rig.sockets.last.commandsOf("subscribe")[0]).not.toHaveProperty("after"); // fresh: nothing held
    await act(async () => router.back());
    expect(rig.sockets.last.commandsOf("unsubscribe")).toEqual([expect.objectContaining({ session: "a" })]);
  });

  it("shows the prompt, the reply, and notes and errors", async () => {
    const rig = await launch([running("a")]);
    await open(rig, "a");
    await feed(
      rig,
      subscribed(),
      ev({ type: "user", data: "Fix the hub" }),
      ev({ type: "text", data: "On it." }),
      ev({ type: "notice", data: "Model changed" }),
      ev({ type: "error", data: "Rate limited" }),
    );
    expect(screen.getByText("Fix the hub")).toBeTruthy();
    expect(screen.getByText("On it.")).toBeTruthy();
    expect(screen.getByText("Model changed")).toBeTruthy();
    expect([dark.amber, light.amber]).toContain(color(screen.getByText("Rate limited")));
  });

  describe("grouped tools", () => {
    it("are one collapsed row in words, and open with a tap", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(
        rig,
        subscribed(),
        tool("1", "Read", "a.rs", "done"),
        tool("2", "Read", "b.rs", "done"),
        tool("3", "Read", "c.rs", "done"),
        tool("4", "commandExecution", "cargo build", "done", "Compiling\nFinished"),
      );
      const row = screen.getByRole("button", { name: /Read 3 files · Ran 1 command/ });
      expect(within(row).getByText("▸ Read 3 files · Ran 1 command")).toBeTruthy();
      expect(screen.queryByText("✓ Read a.rs")).toBeNull();
      expect(row.props.accessibilityState).toMatchObject({ expanded: false });
      await fireEvent.press(row);
      expect(screen.getByText("✓ Read a.rs")).toBeTruthy();
      expect(screen.getByText("✓ Bash cargo build")).toBeTruthy();
      expect(StyleSheet.flatten(screen.getByText("Compiling\nFinished").props.style).fontFamily).toBe(MONO_FACE);
      expect(screen.getByRole("button", { name: /Read 3 files/ }).props.accessibilityState).toMatchObject({ expanded: true });
      await fireEvent.press(screen.getByRole("button", { name: /Read 3 files/ }));
      expect(screen.queryByText("✓ Read a.rs")).toBeNull();
    });

    it("a fresh replay closes the groups the user opened", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), tool("1", "Read", "a.rs", "done"));
      await fireEvent.press(screen.getByRole("button", { name: /Read 1 file/ }));
      expect(screen.getByText("✓ Read a.rs")).toBeTruthy();
      await feed(rig, subscribed(), tool("1", "Read", "a.rs", "done"));
      expect(screen.queryByText("✓ Read a.rs")).toBeNull();
      expect(screen.getByText("▸ Read 1 file")).toBeTruthy();
    });

    it("show a running call with its target", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), tool("1", "Read", "a.rs", "done"), tool("2", "Bash", "cargo test", "running"));
      expect(screen.getByText("▸ Read 1 file")).toBeTruthy();
      expect(screen.getByText("… Bash cargo test")).toBeTruthy();
    });

    it("say stopped for a call its turn ended under", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), tool("2", "Bash", "cargo test", "running"), ev({ type: "stopped", data: null }));
      expect(screen.getByText("… Bash cargo test · stopped")).toBeTruthy();
    });

    it("open a failed call in amber, with its last 8 lines and a count of the rest", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      const out = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
      await feed(rig, subscribed(), tool("1", "Read", "a.rs", "done"), tool("2", "Bash", "cargo test", "failed", out));
      const head = screen.getByText("✗ Bash cargo test");
      expect([dark.amber, light.amber]).toContain(color(head));
      expect(screen.getByText(Array.from({ length: 8 }, (_, i) => `line ${i + 5}`).join("\n"))).toBeTruthy();
      expect(screen.queryByText(/line 4\b/)).toBeNull();
      expect(screen.getByText("+4 more lines")).toBeTruthy();
    });
  });

  it("draws a reply as Markdown while it streams, and once done", async () => {
    const rig = await launch([running("a")]);
    await open(rig, "a");
    await feed(rig, subscribed(), ev({ type: "text", data: "Use **bold** and " }), ev({ type: "text", data: "`code`" }));
    expect(screen.queryByText("Use **bold** and `code`")).toBeNull();
    expect(StyleSheet.flatten(screen.getByText("bold").props.style).fontWeight).toBe("700");
    await feed(rig, ev({ type: "finished", data: "" }));
    expect(StyleSheet.flatten(screen.getByText("bold").props.style).fontWeight).toBe("700");
    expect(StyleSheet.flatten(screen.getByText("code").props.style).fontFamily).toBe(MONO_FACE);
  });

  it("draws a streaming reply in paragraphs, so a chunk lays out only the last", async () => {
    const rig = await launch([running("a")]);
    await open(rig, "a");
    await feed(rig, subscribed(), ev({ type: "text", data: "First paragraph.\n\nSecond" }));
    // Each paragraph is its own <Text>: the one a chunk grows is the only one with new text.
    expect(screen.getByText("First paragraph.")).toBeTruthy();
    await feed(rig, ev({ type: "text", data: " grows" }));
    expect(screen.getByText("Second grows")).toBeTruthy();
    expect(screen.getByText("First paragraph.")).toBeTruthy();
  });

  describe("following the output", () => {
    /** The native scroll view's scrollToEnd, which FlashList's calls in the end. React Native's
     * mock makes it one jest.fn shared by every instance and test, so it starts cleared. */
    const scrollToEnd = () => {
      const spy = jest.spyOn(ScrollView.prototype, "scrollToEnd");
      spy.mockClear();
      return spy;
    };
    /** The transcript scrolled to `y` of `height`, in a window 900 high. */
    const scrolled = async (y: number, height = 3_000) => {
      const list = screen.getByTestId("transcript");
      await act(async () => {
        list.props.onScrollBeginDrag?.({ nativeEvent: { contentOffset: { x: 0, y } } });
        list.props.onScroll({
          nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 400, height }, layoutMeasurement: { width: 400, height: 900 } },
        });
        list.props.onScrollEndDrag?.({ nativeEvent: { contentOffset: { x: 0, y } } });
      });
    };
    /** The content grew, as a layout would say. */
    const grew = async (height: number) => {
      const list = screen.getByTestId("transcript");
      await act(async () => {
        list.props.onContentSizeChange(400, height);
        jest.runOnlyPendingTimers();
      });
    };

    it("sticks to the bottom while new output streams in", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "go" }), ev({ type: "text", data: "one" }));
      const spy = scrollToEnd();
      await feed(rig, ev({ type: "text", data: " two" }));
      await grew(3_000);
      expect(spy).toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "New output below" })).toBeNull();
    });

    it("keeps following at the entry limit, when a new entry is shorter than the old one dropped above", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "go" }), ev({ type: "text", data: "one" }));
      await grew(3_000);
      const spy = scrollToEnd();
      await feed(rig, ev({ type: "notice", data: "a short new row" }));
      await grew(2_750); // the dropped row was taller: the content shrank
      expect(spy).toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "New output below" })).toBeNull();
    });

    /** The transcript's area took a new height, as when the keyboard or a card takes room. */
    const resized = async (height: number) => {
      const area = screen.getByTestId("transcript-area");
      await act(async () => {
        area.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } });
        jest.runOnlyPendingTimers();
      });
    };

    it("keeps the end in view when the area gets shorter (the keyboard opens, a card shows)", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "go" }), ev({ type: "text", data: "a question?" }));
      await grew(3_000);
      await resized(900);
      const spy = scrollToEnd();
      await resized(560); // no new output, only less room
      expect(spy).toHaveBeenCalled();
    });

    it("scrolled up, a shorter area moves nothing", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "go" }), ev({ type: "text", data: "one" }));
      await resized(900);
      await scrolled(2_100);
      await scrolled(400); // the user dragged up
      const spy = scrollToEnd();
      await resized(560);
      expect(spy).not.toHaveBeenCalled();
    });

    it("stays put when the user scrolled up, offers New output below, and the pill scrolls down", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "go" }), ev({ type: "text", data: "one" }));
      await scrolled(2_100);
      await scrolled(400); // the user dragged up
      const spy = scrollToEnd();
      await feed(rig, ev({ type: "text", data: " two" }));
      await grew(3_200);
      expect(spy).not.toHaveBeenCalled();
      const pill = screen.getByRole("button", { name: "New output below" });
      await fireEvent.press(pill);
      await act(async () => {
        jest.runOnlyPendingTimers();
      });
      expect(spy).toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "New output below" })).toBeNull();
    });

    it("scrolled up, content that only grew (a group opened, sizes measured) shows no pill", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "go" }), tool("1", "Read", "a.rs", "done"));
      await scrolled(400);
      const spy = scrollToEnd();
      await fireEvent.press(screen.getByRole("button", { name: /Read 1 file/ }));
      await grew(3_600);
      expect(screen.queryByRole("button", { name: "New output below" })).toBeNull();
      expect(spy).not.toHaveBeenCalled();
      await feed(rig, ev({ type: "text", data: "new" }));
      expect(screen.getByRole("button", { name: "New output below" })).toBeTruthy();
    });

    it("follows again once the user scrolls back to the bottom", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "text", data: "one" }));
      await scrolled(400);
      await feed(rig, ev({ type: "text", data: " two" }));
      expect(screen.getByRole("button", { name: "New output below" })).toBeTruthy();
      await scrolled(2_100);
      expect(screen.queryByRole("button", { name: "New output below" })).toBeNull();
      const spy = scrollToEnd();
      await feed(rig, ev({ type: "text", data: " three" }));
      await grew(3_300);
      expect(spy).toHaveBeenCalled();
    });
  });

  describe("the mascot", () => {
    const mascot = () => within(screen.getByTestId("session-mascot")).getByLabelText(/^Octet, /);
    const approvalEvent = (id: number, action: string) =>
      ev({ type: "approval", data: { id, detail: "", summary: { action, command: null, files: [], cwd: null, scope: "once" } } });
    it("shows the session's state over the transcript: running, idle, and how the turn ended", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
      expect(mascot().props.accessibilityLabel).toBe("Octet, idle");
      expect(mascot().props.width).toBe(44);
      await feed(rig, ev({ type: "started", data: null }), stateFrame({ phase: "running", now: "Running Edit src/main.rs" }));
      expect(mascot().props.accessibilityLabel).toBe("Octet, coding");
      await feed(rig, stateFrame({ phase: "running", now: "Thinking" }));
      expect(mascot().props.accessibilityLabel).toBe("Octet, thinking");
      await feed(rig, ev({ type: "finished", data: "completed" }), stateFrame({ phase: "idle" }));
      expect(mascot().props.accessibilityLabel).toBe("Octet, success");
      await feed(rig, approvalEvent(1, "Run tests"));
      expect(mascot().props.accessibilityLabel).toBe("Octet, approval");
    });

    it("shows error after a failed turn", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "error", data: "The model is overloaded" }), stateFrame({ phase: "idle" }));
      expect(mascot().props.accessibilityLabel).toBe("Octet, error");
    });
  });

  describe("the header and the transcript header", () => {
    const catalogFrame = (current_mode: string, session = "a") => ({
      type: "catalog",
      session,
      catalog: {
        modes: ["ask", "accept-edits", "auto", "full-access"],
        current_mode,
        models: [
          { engine: "claude", selection: "sonnet", name: "Sonnet", id: "claude-sonnet-5" },
          { engine: "claude", selection: "opus", name: "Opus", id: "claude-opus-5" },
        ],
        current: { engine: "claude", selection: "opus" },
      },
    });
    const head = () => within(screen.getByTestId("transcript-header"));

    it("the header has ☰, the session's name ▾ with model · mode, Aa and ⋯; ☰ opens the drawer", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), catalogFrame("auto"));
      expect(screen.getByRole("button", { name: "a, Opus · auto" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Text size" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Usage" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Session info" })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Menu" }));
      expect(screen.getByRole("button", { name: "Close menu" })).toBeTruthy();
    });

    it("⋯ opens Usage for this session, and back returns to the conversation", async () => {
      const rig = await launch([running("a", { usage: "5h 12%" })]);
      await open(rig, "a");
      await fireEvent.press(screen.getByRole("button", { name: "Usage" }));
      expect(rig.view.getPathname()).toBe("/usage");
      expect(screen.getByText("a · a")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(rig.view.getPathname()).toBe(`/session/${k("a")}`);
    });

    it("⋯ pressed twice in one frame opens Usage once", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      const more = screen.getByRole("button", { name: "Usage" });
      // Two presses in one frame: the handler runs twice inside one act, with no render between
      // them (two `fireEvent.press` calls would each open an act of their own, overlapping).
      const press = pressHandler(more);
      expect(typeof press).toBe("function");
      await act(async () => {
        press?.();
        press?.();
      });
      expect(rig.view.getPathname()).toBe("/usage");
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      expect(rig.view.getPathname()).toBe(`/session/${k("a")}`);
    });

    it("⋯ passes the workspace on, and the conversation keeps streaming under Usage", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "usage", data: "5h 1%" }));
      await fireEvent.press(screen.getByRole("button", { name: "Usage" }));
      expect(rig.view.getSearchParams()).toMatchObject({ id: k("a"), workspace: "/Users/me/Projects/a" });
      // The Conversation let go as it left the front and Usage asks for the session: the Mac acks
      // the unsubscribe, and the subscribe that was waiting for it goes out and resumes.
      const handOver = async () => {
        const unsubscribes = rig.sockets.last.commandsOf("unsubscribe");
        await feed(rig, { type: "ack", req: unsubscribes[unsubscribes.length - 1]?.req, message: "ok" });
        await feed(rig, { type: "subscribed", session: "a", from: "cursor", journals: ["j1"] });
      };
      await handOver();
      expect(rig.sockets.last.commandsOf("subscribe")).toHaveLength(2);
      await feed(rig, ev({ type: "usage", data: "5h 2%" }), ev({ type: "finished", data: "completed" }));
      expect(within(screen.getByTestId("this-session")).getByText("5h 2%")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      await handOver();
      expect(rig.sockets.last.commandsOf("subscribe")).toHaveLength(3);
      await feed(rig, ev({ type: "user", data: "still live" }));
      expect(screen.getByText("still live")).toBeTruthy();
    });

    it("an ended session keeps what it left while Usage is open over it", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "usage", data: "5h 9%" }));
      await feed(rig, { type: "sessions", sessions: [running("b")] });
      await fireEvent.press(screen.getByRole("button", { name: "Usage" }));
      expect(within(screen.getByTestId("this-session")).getByText("5h 9%")).toBeTruthy();
      expect(octetStore.getState().bySession.has(k("a"))).toBe(true);
      expect(within(screen.getByTestId("this-session")).getByText("a")).toBeTruthy();
    });

    it("says, at the transcript's top, how many of its oldest entries the phone let go of", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      const prompts = (from: number, n: number) => Array.from({ length: n }, (_, i) => ev({ type: "user", data: `prompt ${from + i}` }));
      await feed(rig, subscribed(), ...prompts(1, 1_000));
      expect(screen.queryByText(/earlier entr/)).toBeNull();
      await feed(rig, ...prompts(1_001, 1));
      expect(screen.getByText("1 earlier entry of this session is on the Mac")).toBeTruthy();
      await feed(rig, ...prompts(1_002, 2_000));
      const line = screen.getByText("2001 earlier entries of this session are on the Mac");
      expect([dark.muted, light.muted]).toContain(color(line));
    });

    it("says Octet's version and Mac, the mode · engine / model, and the phase · workspace", async () => {
      const rig = await launch([info("a", { phase: "idle", workspace: "/Users/me/Projects/a" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), catalogFrame("auto"));
      expect([dark.accent, light.accent]).toContain(color(head().getByText("Octet")));
      expect(head().getByText("v4.5.6 · mac")).toBeTruthy();
      expect([dark.accent, light.accent]).toContain(color(head().getByText("auto")));
      expect(head().getByText("· claude / Opus")).toBeTruthy();
      expect([dark.accent, light.accent]).toContain(color(head().getByText("IDLE")));
      expect(head().getByText("· ~/Projects/a")).toBeTruthy();
      // Ask is muted; an approval waiting is amber.
      await feed(
        rig,
        catalogFrame("ask"),
        ev({ type: "approval", data: { id: 1, detail: "", summary: { action: "Run tests", command: null, files: [], cwd: null, scope: "once" } } }),
      );
      expect([dark.muted, light.muted]).toContain(color(head().getByText("ask")));
      expect([dark.amber, light.amber]).toContain(color(head().getByText("APPROVAL")));
    });

    it("says CONNECTING, not IDLE, while the agent connects, and IDLE once it has", async () => {
      const rig = await launch([info("a", { phase: "connecting" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "connecting", now: "Connecting" }));
      expect(head().getByText("CONNECTING")).toBeTruthy();
      expect(head().queryByText("IDLE")).toBeNull();
      await feed(rig, stateFrame({ phase: "idle", now: "Idle" }));
      expect(head().getByText("IDLE")).toBeTruthy();
      expect(head().queryByText("CONNECTING")).toBeNull();
    });

    it("Aa cycles the transcript's text size, and the next screen opens at it", async () => {
      const rig = await launch([info("a", { phase: "idle" }), info("b", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }), ev({ type: "user", data: "Fix the hub" }));
      const size = () => StyleSheet.flatten(screen.getByText("Fix the hub").props.style).fontSize;
      expect(size()).toBe(13);
      await fireEvent.press(screen.getByRole("button", { name: "Text size" }));
      expect(size()).toBe(14);
      await fireEvent.press(screen.getByRole("button", { name: "Text size" }));
      expect(size()).toBe(12);
      expect(StyleSheet.flatten(head().getByText("IDLE").props.style).fontSize).toBe(12);
    });

    it("opens at the saved text size", async () => {
      await saveSettings({ textSize: 14 });
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "Fix the hub" }));
      expect(StyleSheet.flatten(screen.getByText("Fix the hub").props.style).fontSize).toBe(14);
    });

    it("draws the first transcript at the saved size", async () => {
      await saveSettings({ textSize: 14 });
      // Straight to the session, as a tap on a push does: its first draw of the reply is the
      // first transcript, with nothing opened or pressed before it.
      const rig = await launch([info("a", { phase: "idle" })], sessionPath("a"));
      await feed(rig, subscribed(), ev({ type: "text", data: "All done." }));
      // The reply's words are a span inside its paragraph, which carries the size.
      const paragraph = screen.getByText("All done.").parent;
      expect(StyleSheet.flatten(paragraph?.props.style).fontSize).toBe(14);
    });

    it("dropdown_without_catalog: a session opened from the drawer before its catalog says it is waiting", async () => {
      const rig = await launch([info("a", { phase: "idle" }), info("b", { phase: "idle" })]);
      await open(rig, "a");
      await act(async () => openDrawer());
      await act(async () => void jest.advanceTimersByTime(DRAWER_MS + 20)); // renderRouter runs on fake timers
      await fireEvent.press(screen.getByTestId(`drawer-row-${k("b")}`));
      expect(rig.view.getPathname()).toBe(`/session/${k("b")}`);
      await act(async () => void jest.advanceTimersByTime(DRAWER_MS + 20));
      await feed(rig, other.subscribed());
      await fireEvent.press(screen.getByRole("button", { name: /^b, / }));
      expect(screen.getByText("Waiting for the Mac…")).toBeTruthy();
      expect(screen.queryByText(/^MODEL · /)).toBeNull();
      expect(screen.queryAllByRole("tab", { name: /^(ask|auto|accept-edits)$/ })).toHaveLength(0);
    });
  });

  describe("the Task strip", () => {
    it("shows the goal and its turns, NOW, and the queue's first lines and count, and collapses", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(
        rig,
        subscribed(),
        stateFrame({
          goal: { objective: "Make the hub survive restarts", status: "active", turns: 3, max: 20 },
          now: "Running Bash cargo test",
          queue: ["Then update the docs\nwith the new flags", "Run the gate", "Commit", "Push"],
          queued: 5,
        }),
      );
      const strip = screen.getByTestId("task-strip");
      // Folded at first: one line, NOW and the count.
      expect(within(strip).getByText("Running Bash cargo test · 5 queued")).toBeTruthy();
      expect(within(strip).queryByText("Make the hub survive restarts")).toBeNull();
      const toggle = within(strip).getByRole("button", { name: /^Task/ });
      expect(toggle.props.accessibilityLabel).toMatch(/5 queued/);
      expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
      await fireEvent.press(toggle);
      expect(within(strip).getByText("Make the hub survive restarts")).toBeTruthy();
      expect(within(strip).getByText("active · 3/20 turns")).toBeTruthy();
      expect(within(strip).getByText("Running Bash cargo test")).toBeTruthy();
      expect(within(strip).getByText("Then update the docs")).toBeTruthy();
      expect(within(strip).queryByText(/with the new flags/)).toBeNull();
      expect(within(strip).getByText("Run the gate")).toBeTruthy();
      expect(within(strip).getByText("Commit")).toBeTruthy();
      expect(within(strip).queryByText("Push")).toBeNull();
      expect(within(strip).getByText("+2 more")).toBeTruthy();
      expect(within(strip).getByRole("button", { name: /^Task/ }).props.accessibilityState).toMatchObject({ expanded: true });
      await fireEvent.press(within(strip).getByRole("button", { name: /^Task/ }));
      expect(within(strip).queryByText("Make the hub survive restarts")).toBeNull();
      expect(within(strip).queryByText("Run the gate")).toBeNull();
      expect(within(strip).getByText("Running Bash cargo test · 5 queued")).toBeTruthy();
    });

    it("remembers being opened for the next session's screen", async () => {
      const rig = await launch([running("a"), running("b")]);
      await open(rig, "a");
      await fireEvent.press(within(screen.getByTestId("task-strip")).getByRole("button", { name: /^Task/ }));
      await act(async () => router.back());
      await open(rig, "b");
      const strips = screen.getAllByTestId("task-strip");
      const strip = strips[strips.length - 1];
      if (!strip) throw new Error("no strip");
      expect(within(strip).getByRole("button", { name: /^Task/ }).props.accessibilityState).toMatchObject({ expanded: true });
      expect(within(strip).getByText("GOAL")).toBeTruthy();
    });

    it("says when there is no goal and nothing queued, and falls back to the phase", async () => {
      const rig = await launch([info("a", { phase: "idle" })]);
      await open(rig, "a");
      await feed(rig, subscribed(), stateFrame({ phase: "idle" }));
      const strip = screen.getByTestId("task-strip");
      await fireEvent.press(within(strip).getByRole("button", { name: /^Task/ }));
      expect(within(strip).getByText("No goal")).toBeTruthy();
      expect(within(strip).getByText("Idle")).toBeTruthy();
      expect(within(strip).getByText("Nothing queued")).toBeTruthy();
    });
  });

  describe("states", () => {
    it("an ended session says so and keeps its transcript, and leaving drops it", async () => {
      const rig = await launch([running("a"), running("b")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "Fix the hub" }));
      await feed(rig, { type: "sessions", sessions: [running("b")] });
      expect(screen.getByText("This session ended")).toBeTruthy();
      expect(screen.getByText("Fix the hub")).toBeTruthy();
      expect(octetStore.getState().bySession.has(k("a"))).toBe(true);
      await act(async () => router.back());
      expect(octetStore.getState().bySession.has(k("a"))).toBe(false);
    });

    it("a session the hub refused to stream shows the reason", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      const [command] = rig.sockets.last.commandsOf("subscribe");
      await feed(rig, { type: "refused", req: command?.req, reason: "That session is not available", code: "unavailable" });
      expect(screen.getByText("That session is not available")).toBeTruthy();
    });

    it("a session the phone knows nothing of and the Mac does not list is gone, with a way back", async () => {
      const rig = await launch([running("a")], sessionPath("zzz"));
      expect(await screen.findByText("This session isn't running anymore")).toBeTruthy();
      expect(screen.getByText("Back to the Inbox")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Back to the Inbox" }));
      expect(rig.view.getPathname()).toBe("/");
    });

    it("a deep-linked session the hub refuses is gone too, with a way back, and its view is dropped on leaving", async () => {
      const rig = await launch([running("a")], sessionPath("zzz"));
      const [command] = rig.sockets.last.commandsOf("subscribe");
      expect(command).toMatchObject({ session: "zzz" });
      await feed(rig, { type: "refused", req: command?.req, reason: "No such session", code: "invalid" });
      expect(octetStore.getState().bySession.get(k("zzz"))?.failed).toBe("No such session");
      expect(screen.getByText("This session isn't running anymore")).toBeTruthy();
      expect(screen.queryByTestId("transcript")).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Back to the Inbox" }));
      expect(rig.view.getPathname()).toBe("/");
      expect(octetStore.getState().bySession.has(k("zzz"))).toBe(false);
    });

    it("offline, the transcript stays under a banner", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "Fix the hub" }));
      await act(async () => {
        rig.sockets.last.drop();
      });
      expect(screen.getByText("Can't reach your Mac")).toBeTruthy();
      expect(screen.getByText("Fix the hub")).toBeTruthy();
    });

    it("a fresh replay keeps the old transcript up until its first page arrives", async () => {
      const rig = await launch([running("a")]);
      await open(rig, "a");
      await feed(rig, subscribed(), ev({ type: "user", data: "before" }));
      await feed(rig, subscribed());
      expect(screen.getByText("before")).toBeTruthy();
      await feed(rig, ev({ type: "user", data: "after" }));
      expect(screen.queryByText("before")).toBeNull();
      expect(screen.getByText("after")).toBeTruthy();
    });
  });

  it("100 text deltas re-render only the streaming row, once per batch, and no Inbox card", async () => {
    const rig = await launch([running("a"), running("b"), running("c")]);
    await open(rig, "a");
    await feed(
      rig,
      subscribed(),
      ev({ type: "user", data: "go" }),
      tool("1", "Read", "a.rs", "done"),
      ev({ type: "notice", data: "note" }),
      ev({ type: "text", data: "start" }),
    );
    const rows = jest.spyOn(words, "rowRole");
    const cards = jest.spyOn(cardWords, "cardLabel");
    const batches = 10;
    for (let b = 0; b < batches; b++) {
      await act(async () => {
        for (let i = 0; i < 100 / batches; i++) rig.sockets.last.receive(ev({ type: "text", data: ` ${b * 10 + i}` }));
        rig.clock.advance(50);
      });
    }
    expect(screen.getByText(/start 0 1 2 .* 99$/)).toBeTruthy();
    expect(rows.mock.calls.length).toBeGreaterThan(0);
    expect(rows.mock.calls.length).toBeLessThanOrEqual(100 / batches + 2);
    expect(cards).not.toHaveBeenCalled();
    // Another session's output, straight into the store: nothing on this screen draws again.
    rows.mockClear();
    await act(async () => {
      applyM(octetStore, 
        Array.from({ length: 50 }, (_, i) => ({ v: 1, ...other.ev({ type: "text", data: `b${i}` }) }) as never),
      );
    });
    expect(octetStore.getState().bySession.get(k("b"))?.transcript.entries).toHaveLength(1);
    expect(rows).not.toHaveBeenCalled();
  });
});
