// The Conversation's header (☰, the session's name ▾, Aa, ⋯) and the Session info sheet. Its model
// and mode menu is in ConvoHeader.menu.test.tsx.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { Profiler } from "react";
import { StyleSheet } from "react-native";

import { Refusal, type BatchItem } from "../client/HubClient";
import { MENU_DISMISS_MS } from "./ModelModeMenu";
import { closeDrawer, drawerStore, setDrawerEnabled } from "../drawer";
import { SETTINGS_KEY, saveSettings } from "../persist";
import { octetStore } from "../store";
import { applyM } from "../testing/keys";
import { textSizeStore } from "../textSize";
import { resetTextSize } from "../testing/textSizeRig";
import { rig } from "../testing/controlsRig";
import { LARGEST_TEXT, flush, setTextScale } from "../testing/ui";
import { CHROME_SCALE, dark, light } from "../theme";
import { auth, CATALOG, RAW, SESSION, subject, hear, header, button, press, title, openMenu, openInfo, color } from "../testing/convoHeaderRig";

beforeEach(async () => {
  jest.useFakeTimers();
  await AsyncStorage.clear();
  await saveSettings({ faceId: false });
  octetStore.getState().reset();
  resetTextSize();
  auth.authenticateAsync.mockClear();
});
afterEach(() => {
  closeDrawer();
  setDrawerEnabled(false);
  jest.useRealTimers();
});

describe("the conversation header", () => {
  it("shows ☰, the session's name ▾ with model · mode under it, Aa and ⋯ (Usage)", async () => {
    await hear(CATALOG);
    await render(header(rig()));
    expect(screen.getByText("octet")).toBeTruthy();
    expect(screen.getByText("▾")).toBeTruthy();
    expect(screen.getByText("Sonnet · ask")).toBeTruthy();
    expect(title().props.accessibilityLabel).toBe("octet, Sonnet · ask");
    for (const name of ["Menu", "Text size", "Usage"]) expect(button(name)).toBeTruthy();
    // Session info is in the ▾ menu now, not behind ⋯.
    expect(button("Session info")).toBeNull();
    // Each is at least 44 × 44.
    for (const name of ["Menu", "Text size", "Usage"]) {
      const style = StyleSheet.flatten(screen.getByRole("button", { name }).props.style);
      expect(style.minHeight ?? style.height).toBeGreaterThanOrEqual(44);
      expect(style.minWidth ?? style.width).toBeGreaterThanOrEqual(44);
    }
  });

  it("falls back to the listed model and mode before a catalog, and to the mode alone", async () => {
    await hear(null, { model: "claude-opus-5", mode: "auto" });
    const view = await render(header(rig()));
    expect(screen.getByText("claude-opus-5 · auto")).toBeTruthy();
    await hear(null, { mode: "auto" });
    await view.rerender(header(rig()));
    expect(screen.getByText("auto")).toBeTruthy();
  });

  it("keeps the title once the session leaves the list", async () => {
    await hear(CATALOG);
    await render(header(rig()));
    await act(async () => void applyM(octetStore, [{ v: 1, type: "sessions", sessions: [] }] as BatchItem[]));
    expect(screen.getByText("octet")).toBeTruthy();
  });

  it("☰ opens the drawer", async () => {
    setDrawerEnabled(true);
    await hear(CATALOG);
    await render(header(rig()));
    await press("Menu");
    expect(drawerStore.getState().open).toBe(true);
  });

  it("draws nothing again while the session streams, or while another session changes", async () => {
    await hear(CATALOG);
    let commits = 0;
    await render(
      <Profiler id="header" onRender={() => void (commits += 1)}>
        {header(rig())}
      </Profiler>,
    );
    commits = 0;
    let seq = 0;
    for (let b = 0; b < 10; b++) {
      await act(async () => {
        applyM(octetStore, 
          Array.from({ length: 10 }, (_, i) => ({
            v: 1,
            type: "event",
            session: RAW,
            journal: "j1",
            seq: ++seq,
            event: { type: "text", data: ` ${b * 10 + i}` },
          })) as BatchItem[],
        );
      });
    }
    await act(async () => {
      applyM(octetStore, [
        { v: 1, type: "sessions", sessions: [subject(), { ...subject(), id: "other", phase: "running" }] },
        { v: 1, type: "state", session: RAW, state: { phase: "running", queue: [], queued: 0, mode: "ask", approvals: [], now: "Thinking" } },
      ] as BatchItem[]);
    });
    expect(octetStore.getState().bySession.get(SESSION)?.transcript.entries.length).toBeGreaterThan(0);
    expect(commits).toBe(0);
  });

  describe("Aa", () => {
    const saved = async () => JSON.parse((await AsyncStorage.getItem(SETTINGS_KEY)) ?? "{}").textSize;

    it("cycles the transcript's text size 13 → 14 → 12 → 13 and saves it", async () => {
      await hear(CATALOG);
      await render(header(rig()));
      expect(textSizeStore.getState().size).toBe(13);
      await press("Text size");
      expect(textSizeStore.getState().size).toBe(14);
      expect(await saved()).toBe(14);
      await press("Text size");
      expect(textSizeStore.getState().size).toBe(12);
      expect(await saved()).toBe(12);
      await press("Text size");
      expect(textSizeStore.getState().size).toBe(13);
      expect(await saved()).toBe(13);
    });

    it("does not draw the header again", async () => {
      await hear(CATALOG);
      let commits = 0;
      await render(
        <Profiler id="header" onRender={() => void (commits += 1)}>
          {header(rig())}
        </Profiler>,
      );
      commits = 0;
      await press("Text size");
      await press("Text size");
      expect(textSizeStore.getState().size).toBe(12);
      expect(commits).toBe(0);
    });
  });

  describe("⋯ Usage", () => {
    it("opens the Usage screen through onUsage, and nothing else", async () => {
      await hear(CATALOG);
      const onUsage = jest.fn();
      const covered = jest.fn();
      await render(header(rig(), { onUsage, onCovered: covered }));
      expect(onUsage).not.toHaveBeenCalled();
      await press("Usage");
      expect(onUsage).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("info")).toBeNull();
      expect(screen.queryByTestId("menu")).toBeNull();
    });
  });

  describe("Session info, from the ▾ menu", () => {
    it("shows engine / model, the mode, the workspace and the session id, and closes", async () => {
      await hear(CATALOG);
      const covered = jest.fn();
      await render(header(rig(), { onCovered: covered }));
      await openInfo();
      const sheet = within(screen.getByTestId("info"));
      expect(sheet.getByText("Session info")).toBeTruthy();
      expect(sheet.getByText("claude / Sonnet")).toBeTruthy();
      expect(sheet.getByText("ask")).toBeTruthy();
      expect(sheet.getByText("/Users/me/Projects/octet")).toBeTruthy();
      expect(sheet.getByText(RAW)).toBeTruthy();
      expect(covered).toHaveBeenLastCalledWith(true);
      await press("Close");
      expect(screen.queryByTestId("info")).toBeNull();
      expect(covered).toHaveBeenLastCalledWith(false);
    });

    it("puts Close under its heading at a large text size, where the two no longer fit side by side", async () => {
      await hear(CATALOG);
      await render(header(rig()));
      await openInfo();
      const head = () => StyleSheet.flatten(within(screen.getByTestId("info")).getByText("Session info").parent!.props.style) as Record<string, unknown>;
      expect(head()).toMatchObject({ flexDirection: "row", justifyContent: "space-between" });
      await setTextScale(LARGEST_TEXT);
      // Only the simulator proves Close is whole on the screen; this pins the column it is in.
      expect(head()).toMatchObject({ flexDirection: "column", alignItems: "flex-start" });
      await press("Close");
      expect(screen.queryByTestId("info")).toBeNull();
    });

    it("is modal to a screen reader, whose escape closes it", async () => {
      await hear(CATALOG);
      const covered = jest.fn();
      await render(header(rig(), { onCovered: covered }));
      await openInfo();
      expect(screen.getByTestId("info-body").props.accessibilityViewIsModal).toBe(true);
      await act(async () => screen.getByTestId("info-body").props.onAccessibilityEscape());
      await flush(0);
      expect(screen.queryByTestId("info")).toBeNull();
      expect(covered).toHaveBeenLastCalledWith(false);
    });

    it("opens from the menu's Session info row, with the session's short id", async () => {
      await hear(CATALOG);
      await render(header(rig()));
      await openMenu();
      expect(screen.getByText("a1b2c3 ›")).toBeTruthy();
      await press("Session info, a1b2c3");
      // The info sheet waits for the menu's Modal to go (iOS drops a Modal shown over one leaving).
      expect(screen.queryByTestId("menu")).toBeNull();
      expect(screen.queryByTestId("info")).toBeNull();
      await flush(MENU_DISMISS_MS + 50);
      expect(within(screen.getByTestId("info")).getByText(RAW)).toBeTruthy();
    });
  });

  // Moved from the old session controls: End lives in Session info now.
  describe("End, in Session info", () => {
    const disabledNow = (name: string) => screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;

    it("shows End only when idle, and asks first", async () => {
      await hear(CATALOG);
      const r = rig();
      const view = await render(header(r, { phase: "idle" }));
      await openInfo();
      expect(button("End session")).toBeTruthy();
      await press("End session");
      expect(r.send).not.toHaveBeenCalled();
      expect(screen.getByText("End this session?")).toBeTruthy();
      await press("Keep it");
      expect(screen.queryByText("End this session?")).toBeNull();
      expect(r.send).not.toHaveBeenCalled();
      await press("End session");
      await press("Yes, end it");
      expect(r.sent).toEqual([{ type: "end", session: SESSION }]);
      await view.rerender(header(r, { phase: "running" }));
      expect(button("End session")).toBeNull();
      for (const phase of ["connecting", "stopped"] as const) {
        await view.rerender(header(r, { phase }));
        expect(button("End session")).toBeNull();
      }
    });

    it("is not offered for a session that takes no commands", async () => {
      await hear(CATALOG);
      await render(header(rig(), { phase: "idle", live: false }));
      // No ▾ menu, so no way to Session info (and ⋯ is Usage).
      expect(title().props.accessibilityState?.disabled).toBe(true);
      await press("Usage");
      expect(button("End session")).toBeNull();
      expect(screen.queryByTestId("info")).toBeNull();
    });

    it("shows the refusal of an end, in fg, and the confirmation goes", async () => {
      await hear(CATALOG);
      const r = rig();
      await render(header(r, { phase: "idle" }));
      await openInfo();
      await press("End session");
      await press("Yes, end it");
      r.waiting[0]?.reject(new Refusal("turn_open", "A turn is still open"));
      await flush(0);
      expect([dark.fg, light.fg]).toContain(color(screen.getByText("A turn is still open")));
      expect(screen.queryByText("End this session?")).toBeNull();
    });

    it("forgets a half-made End when the phase changes", async () => {
      await hear(CATALOG);
      const r = rig();
      const view = await render(header(r, { phase: "idle" }));
      await openInfo();
      await press("End session");
      expect(screen.getByText("End this session?")).toBeTruthy();
      await view.rerender(header(r, { phase: "running" }));
      await view.rerender(header(r, { phase: "idle" }));
      expect(screen.queryByText("End this session?")).toBeNull();
      expect(button("End session")).toBeTruthy();
    });

    it("forgets a half-made End when the sheet closes", async () => {
      await hear(CATALOG);
      await render(header(rig(), { phase: "idle" }));
      await openInfo();
      await press("End session");
      await press("Close");
      await openInfo();
      expect(screen.queryByText("End this session?")).toBeNull();
    });

    it("says Ending… after End's ack, disabled, until the phase moves on", async () => {
      await hear(CATALOG);
      const r = rig();
      const view = await render(header(r, { phase: "idle" }));
      await openInfo();
      await press("End session");
      await press("Yes, end it");
      r.waiting[0]?.resolve();
      await flush(0);
      expect(button("End session")).toBeNull();
      expect(disabledNow("Ending…")).toBe(true);
      await press("Ending…");
      expect(r.send).toHaveBeenCalledTimes(1);
      await view.rerender(header(r, { phase: "running" }));
      await view.rerender(header(r, { phase: "idle" }));
      expect(button("End session")).toBeTruthy();
    });

    it("keeps a sent End and its failure while the sheet is closed, until the phase moves on", async () => {
      await hear(CATALOG);
      const r = rig();
      const view = await render(header(r, { phase: "idle" }));
      await openInfo();
      await press("End session");
      await press("Yes, end it");
      await press("Close");
      await openInfo();
      expect(screen.getByRole("button", { name: "End session" }).props.accessibilityState).toMatchObject({ disabled: true, busy: true });
      r.waiting[0]?.reject(new Refusal("turn_open", "A turn is still open"));
      await flush(0);
      await press("Close");
      await openInfo();
      expect(screen.getByText("A turn is still open")).toBeTruthy();
      await press("End session");
      await press("Yes, end it");
      r.waiting[1]?.resolve();
      await flush(0);
      await press("Close");
      await openInfo();
      expect(disabledNow("Ending…")).toBe(true);
      await view.rerender(header(r, { phase: "running" }));
      await view.rerender(header(r, { phase: "idle" }));
      expect(button("End session")).toBeTruthy();
    });

    it("offline, End sends nothing, then comes back with the link", async () => {
      await hear(CATALOG);
      const r = rig();
      const view = await render(header(r, { phase: "idle", offline: true }));
      await openInfo();
      expect(disabledNow("End session")).toBe(true);
      await press("End session");
      expect(button("Yes, end it")).toBeNull();
      expect(r.send).not.toHaveBeenCalled();
      await view.rerender(header(r, { phase: "idle" }));
      expect(disabledNow("End session")).toBe(false);
    });

    it("a half-made End cannot be confirmed once the link drops", async () => {
      await hear(CATALOG);
      const r = rig();
      const view = await render(header(r, { phase: "idle" }));
      await openInfo();
      await press("End session");
      await view.rerender(header(r, { phase: "idle", offline: true }));
      expect(disabledNow("Yes, end it")).toBe(true);
      await press("Yes, end it");
      expect(r.send).not.toHaveBeenCalled();
    });
  });

  it("grows with a large text size: its row is at least 44 pt, ☰ Aa ⋯ are capped, and the menu opens under it", async () => {
    await hear(CATALOG);
    await render(header(rig()));
    await setTextScale(LARGEST_TEXT);
    const bar = screen.getByTestId("convo-bar");
    const style = StyleSheet.flatten(bar.props.style);
    expect(style.height).toBeUndefined();
    expect(style.minHeight).toBe(44);
    for (const glyph of ["☰", "Aa", "⋯"]) expect(screen.getByText(glyph).props.maxFontSizeMultiplier).toBe(CHROME_SCALE);
    // The session's name is content: it is never capped.
    expect(screen.getByText("octet").props.maxFontSizeMultiplier).toBeUndefined();
    await fireEvent(bar, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 121 } } });
    await openMenu();
    expect(StyleSheet.flatten(screen.getByTestId("menu-panel").props.style).marginTop).toBe(121 + 2);
  });
});
