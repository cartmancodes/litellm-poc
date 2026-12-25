// The Conversation header's model and mode menu (the session's name ▾). The menu carries the guarded
// full-access flow and the provider-switch confirm that the old Mode and model sheet had.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { AppState, StyleSheet } from "react-native";

import { Refusal } from "../client/HubClient";
import { APPROVAL_WAITING, FULL_ACCESS_ON, MODE_HELP, ModelModeMenu, WAITING_FOR_MAC } from "./ModelModeMenu";
import { closeDrawer, setDrawerEnabled } from "../drawer";
import { saveSettings } from "../persist";
import { requestMenu } from "../convoMenu";
import type { CatalogInfo } from "../protocol";
import { octetStore } from "../store";
import { resetTextSize } from "../testing/textSizeRig";
import { rig, type Rig } from "../testing/controlsRig";
import { flush } from "../testing/ui";
import { dark, light } from "../theme";
import { auth, CATALOG, SESSION, hear, header, noop, button, press, title, openMenu, color } from "../testing/convoHeaderRig";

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

describe("the ▾ menu", () => {
  it("opens for the prompt line's /model, for this session only, and not for one that takes no commands", async () => {
    await hear(CATALOG);
    const view = await render(header(rig()));
    await act(async () => void requestMenu("someone-else"));
    expect(screen.queryByTestId("menu")).toBeNull();
    await act(async () => void requestMenu(SESSION));
    expect(screen.getByTestId("menu")).toBeTruthy();
    await press("Close");
    await view.rerender(header(rig(), { live: false }));
    await act(async () => void requestMenu(SESSION));
    expect(screen.queryByTestId("menu")).toBeNull();
  });

  it("opens for /model only on the screen in front: a copy behind another screen ignores it", async () => {
    await hear(CATALOG);
    const view = await render(header(rig(), { focused: false }));
    let ran = true;
    await act(async () => void (ran = requestMenu(SESSION)));
    expect(ran).toBe(false);
    expect(screen.queryByTestId("menu")).toBeNull();
    await view.rerender(header(rig(), { focused: true }));
    await act(async () => void (ran = requestMenu(SESSION)));
    expect(ran).toBe(true);
    expect(screen.getByTestId("menu")).toBeTruthy();
  });

  it("lists the session engine's models with ✓ on the current one, and other engines' after", async () => {
    await hear(CATALOG);
    await render(header(rig()));
    await openMenu();
    const menu = within(screen.getByTestId("menu"));
    const names = menu.getAllByText(/^(MODEL · claude|MODEL · codex|Sonnet|Opus|Haiku|GPT)$/).map((n) => n.props.children);
    expect(names).toEqual(["MODEL · claude", "Sonnet", "Opus", "Haiku", "MODEL · codex", "GPT"]);
    const current = screen.getByRole("button", { name: "Sonnet, current" });
    expect(within(current).getByText("✓")).toBeTruthy();
    expect([dark.accent, light.accent]).toContain(color(within(current).getByText("Sonnet")));
    expect(within(screen.getByRole("button", { name: "Opus" })).queryByText("✓")).toBeNull();
    expect(StyleSheet.flatten(current.props.style).minHeight).toBeGreaterThanOrEqual(44);
  });

  it("a model tap sends set_model, and the ack closes the menu", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await press("Opus");
    expect(r.sent).toEqual([{ type: "set_model", session: SESSION, selection: "opus" }]);
    expect(screen.getAllByText("Changing…").length).toBeGreaterThan(0);
    await act(async () => r.waiting[0]?.resolve());
    expect(screen.queryByTestId("menu")).toBeNull();
  });

  it("does nothing for the current model or mode", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await press("Sonnet, current");
    await fireEvent.press(screen.getByRole("tab", { name: "ask" }));
    await flush(0);
    expect(r.send).not.toHaveBeenCalled();
  });

  it("warns about a provider switch and sends only after Switch", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await press("GPT");
    expect(r.send).not.toHaveBeenCalled();
    expect(screen.getByText("Switches to Codex; the conversation carries over")).toBeTruthy();
    await press("Opus"); // another choice drops the warning
    expect(screen.queryByText(/Switches to/)).toBeNull();
    await act(async () => r.waiting[0]?.resolve());
    await hear(CATALOG);
    await openMenu();
    await press("GPT");
    await press("Switch");
    expect(r.sent.at(-1)).toEqual({ type: "set_model", session: SESSION, selection: "gpt" });
  });

  it("the Segmented control sends set_mode, and shows the current mode's help", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    expect(screen.getByText("PERMISSION MODE")).toBeTruthy();
    const tabs = screen.getAllByRole("tab").map((t) => t.props.accessibilityLabel);
    expect(tabs).toEqual(["ask", "accept-edits", "auto"]);
    expect(screen.getByRole("tab", { name: "ask" }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByText(MODE_HELP.ask)).toBeTruthy();
    expect(MODE_HELP.ask).toBe("Ask before every command and edit.");
    await fireEvent.press(screen.getByRole("tab", { name: "auto" }));
    await flush(0);
    expect(r.sent).toEqual([{ type: "set_mode", session: SESSION, mode: "auto" }]);
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    await act(async () => r.waiting[0]?.resolve());
    // The menu stays; the Mac's catalog moves the selection and the help.
    await hear({ ...CATALOG, current_mode: "auto" });
    expect(screen.getByRole("tab", { name: "auto" }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByText("Run commands and edits without asking.")).toBeTruthy();
    await hear({ ...CATALOG, current_mode: "accept-edits" });
    expect(screen.getByText("Edit files without asking; still ask before commands.")).toBeTruthy();
  });

  it("offers only the modes the catalog lists", async () => {
    await hear({ ...CATALOG, modes: ["ask", "auto"] });
    await render(header(rig()));
    await openMenu();
    expect(screen.getAllByRole("tab").map((t) => t.props.accessibilityLabel)).toEqual(["ask", "auto"]);
    expect(button("Full access…")).toBeNull();
  });

  it("shows a refusal in the hub's words, in fg, and stays open", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await fireEvent.press(screen.getByRole("tab", { name: "auto" }));
    await flush(0);
    await act(async () => r.waiting[0]?.reject(new Refusal("busy", "Finish or cancel the current turn first")));
    const note = screen.getByText("Finish or cancel the current turn first");
    expect([dark.fg, light.fg]).toContain(color(note));
    expect(screen.getByTestId("menu")).toBeTruthy();
    await press("Opus"); // sending again clears it
    expect(screen.queryByText("Finish or cancel the current turn first")).toBeNull();
  });

  it("says a lost command may have reached the Mac", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await press("Opus");
    await act(async () => r.waiting[0]?.reject(new Refusal("lost", "connection dropped")));
    expect(screen.getByText(/Not sure this reached the Mac/)).toBeTruthy();
  });

  it("dropdown_without_catalog: says it is waiting for the Mac and lists no models", async () => {
    await hear(null);
    await render(header(rig()));
    expect(screen.getByText("octet")).toBeTruthy();
    await openMenu();
    expect(screen.getByText(WAITING_FOR_MAC)).toBeTruthy();
    expect(WAITING_FOR_MAC).toBe("Waiting for the Mac…");
    expect(screen.queryByText(/^MODEL · /)).toBeNull();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(button("Full access…")).toBeNull();
    expect(button("Session info, a1b2c3")).toBeTruthy();
    // The catalog comes: the menu fills in.
    await hear(CATALOG);
    expect(screen.queryByText(WAITING_FOR_MAC)).toBeNull();
    expect(button("Sonnet, current")).toBeTruthy();
  });

  it("closes on the scrim and on Android back, and says it covers the screen while open", async () => {
    await hear(CATALOG);
    const covered = jest.fn();
    await render(header(rig(), { onCovered: covered }));
    await openMenu();
    expect(covered).toHaveBeenLastCalledWith(true);
    await fireEvent.press(screen.getByTestId("menu-scrim"));
    expect(screen.queryByTestId("menu")).toBeNull();
    expect(covered).toHaveBeenLastCalledWith(false);
    await openMenu();
    await act(async () => screen.getByTestId("menu").props.onRequestClose());
    expect(screen.queryByTestId("menu")).toBeNull();
  });

  it("a screen reader closes it by its Close button, or by escape, but not while a change is out", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    const closer = () => screen.getByRole("button", { name: "Close" });
    expect(closer().props.accessibilityState).toMatchObject({ disabled: false });
    await press("Close");
    expect(screen.queryByTestId("menu")).toBeNull();
    await openMenu();
    await act(async () => screen.getByTestId("menu-panel").props.onAccessibilityEscape());
    expect(screen.queryByTestId("menu")).toBeNull();
    // A change is out: Close is off, and neither it nor escape closes the menu.
    await openMenu();
    await press("Opus");
    expect(closer().props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(closer());
    await act(async () => screen.getByTestId("menu-panel").props.onAccessibilityEscape());
    expect(screen.getByTestId("menu")).toBeTruthy();
    await act(async () => r.waiting[0]?.reject(new Refusal("busy", "Finish the turn first")));
    expect(closer().props.accessibilityState).toMatchObject({ disabled: false });
    await press("Close");
    expect(screen.queryByTestId("menu")).toBeNull();
  });

  it("cannot be closed while a change is out; the refusal lands in it", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await press("Opus");
    await fireEvent.press(screen.getByTestId("menu-scrim"));
    await act(async () => screen.getByTestId("menu").props.onRequestClose());
    expect(screen.getByTestId("menu")).toBeTruthy();
    await act(async () => r.waiting[0]?.reject(new Refusal("busy", "Finish the turn first")));
    expect(screen.getByText("Finish the turn first")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("menu-scrim"));
    expect(screen.queryByTestId("menu")).toBeNull();
  });

  it("points out an approval that comes while it is open, in amber", async () => {
    await hear(CATALOG);
    const view = await render(header(rig()));
    await openMenu();
    expect(screen.queryByText(APPROVAL_WAITING)).toBeNull();
    await view.rerender(header(rig(), { approval: true }));
    expect([dark.amber, light.amber]).toContain(color(screen.getByText(APPROVAL_WAITING)));
  });

  it("offline, its choices are off and send nothing", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r, { offline: true }));
    await openMenu();
    expect(button("Opus")?.props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByRole("tab", { name: "auto" }).props.accessibilityState?.disabled).toBe(true);
    await press("Opus");
    await fireEvent.press(screen.getByRole("tab", { name: "auto" }));
    await press("Full access…");
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("is not offered for a session that takes no commands", async () => {
    await hear(CATALOG);
    await render(header(rig(), { live: false }));
    expect(title().props.accessibilityState).toMatchObject({ disabled: true });
    await openMenu();
    expect(screen.queryByTestId("menu")).toBeNull();
    expect(screen.queryByText("▾")).toBeNull();
  });

  it("clips a long model name in its label", async () => {
    await hear({ ...CATALOG, models: [{ engine: "claude", selection: "long", name: "M".repeat(300), id: "long" }], current: null });
    await render(header(rig()));
    await openMenu();
    expect(screen.getByRole("button", { name: /^MMM/ }).props.accessibilityLabel.length).toBeLessThanOrEqual(130);
  });

  it("marks no model current when the catalog names none", async () => {
    await hear({ ...CATALOG, current: null });
    await render(header(rig()));
    await openMenu();
    expect(button("Sonnet, current")).toBeNull();
    expect(screen.queryByText("✓")).toBeNull();
    await fireEvent.press(screen.getByTestId("menu-scrim"));
    const { current: _drop, ...bare } = CATALOG;
    void _drop;
    await hear(bare);
    await openMenu();
    expect(button("Sonnet, current")).toBeNull();
    expect(screen.queryByText("✓")).toBeNull();
  });

  it("treats every model as the same engine when none is current", async () => {
    await hear({ ...CATALOG, current: null });
    const r = rig();
    await render(header(r));
    await openMenu();
    await press("GPT");
    expect(screen.queryByText(/Switches to/)).toBeNull();
    expect(r.sent).toEqual([{ type: "set_model", session: SESSION, selection: "gpt" }]);
  });

  it("lists a duplicated model once", async () => {
    await hear({ ...CATALOG, models: [...CATALOG.models, { engine: "claude", selection: "sonnet", name: "Sonnet again", id: "x" }] });
    await render(header(rig()));
    await openMenu();
    expect(screen.getAllByRole("button", { name: /^Sonnet/ })).toHaveLength(1);
    expect(screen.queryByText("Sonnet again")).toBeNull();
  });
});

describe("full access from the menu", () => {
  const FULL = "Full access…";
  const field = () => screen.getByLabelText("Type full access to confirm");
  const menu = (r: Rig, catalog: CatalogInfo = CATALOG, offline = false) => (
    <ModelModeMenu session={SESSION} engine="claude" catalog={catalog} send={r.send} offline={offline} top={0} onClose={noop} onInfo={noop} />
  );

  it("opens the guarded flow: Face ID, then the exact words, then set_mode with confirm", async () => {
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await press(FULL);
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
    expect(r.send).not.toHaveBeenCalled();
    const turnOn = () => screen.getByRole("button", { name: "Turn on full access" });
    expect(turnOn().props.accessibilityState.disabled).toBe(true);
    for (const wrong of ["Full access", "full access ", " full access", "fullaccess"]) {
      await fireEvent.changeText(field(), wrong);
      expect(turnOn().props.accessibilityState.disabled).toBe(true);
    }
    await fireEvent.changeText(field(), "full access");
    await press("Turn on full access");
    expect(r.sent).toEqual([{ type: "set_mode", session: SESSION, mode: "full-access", confirm: "full access" }]);
    await act(async () => r.waiting[0]?.resolve());
    expect(screen.queryByTestId("menu")).toBeNull();
  });

  it("warns in amber, and asks for Face ID even with the setting off", async () => {
    const r = rig();
    await render(menu(r));
    expect([dark.amber, light.amber]).toContain(color(screen.getByText("The agent can run any command without asking.")));
    await press(FULL);
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
  });

  it("sends nothing and shows no field when Face ID fails", async () => {
    auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: "user_cancel" });
    const r = rig();
    await render(menu(r));
    await press(FULL);
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("says it needs Face ID when there is none", async () => {
    auth.isEnrolledAsync.mockResolvedValueOnce(false);
    const r = rig();
    await render(menu(r));
    await press(FULL);
    expect(screen.getByText("Full access needs Face ID set up on this phone.")).toBeTruthy();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("does nothing when full access is the current mode", async () => {
    const r = rig();
    await render(menu(r, { ...CATALOG, current_mode: "full-access" }));
    expect(screen.getAllByRole("tab").every((t) => !t.props.accessibilityState.selected)).toBe(true);
    await press("Full access, current");
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    expect(r.send).not.toHaveBeenCalled();
    // The help line says it is on, rather than repeating the row's warning.
    expect(screen.getByText(FULL_ACCESS_ON)).toBeTruthy();
    expect(FULL_ACCESS_ON).toBe("Full access is on.");
    expect(screen.getAllByText("The agent can run any command without asking.")).toHaveLength(1);
  });

  it("says it needs Face ID when the phone has no biometric hardware", async () => {
    auth.hasHardwareAsync.mockResolvedValueOnce(false);
    const r = rig();
    await render(menu(r));
    await press(FULL);
    expect(screen.getByText("Full access needs Face ID set up on this phone.")).toBeTruthy();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("focuses the field", async () => {
    await render(menu(rig()));
    await press(FULL);
    expect(field().props.autoFocus).toBe(true);
  });

  it("arms nothing when the desk changes the mode while Face ID is up", async () => {
    let finish: (r: LocalAuthentication.LocalAuthenticationResult) => void = () => {};
    auth.authenticateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const r = rig();
    const view = await render(menu(r));
    await fireEvent.press(screen.getByRole("button", { name: FULL }));
    await flush(0);
    await view.rerender(menu(r, { ...CATALOG, current_mode: "auto" }));
    await act(async () => finish({ success: true }));
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("a refusal disarms it: the next try asks for Face ID again", async () => {
    const r = rig();
    await render(menu(r));
    await press(FULL);
    await fireEvent.changeText(field(), "full access");
    await press("Turn on full access");
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull(); // sent: spent
    await act(async () => r.waiting[0]?.reject(new Refusal("not_allowed", "Full access is off on this Mac")));
    expect(screen.getByText("Full access is off on this Mac")).toBeTruthy();
    expect(button("Turn on full access")).toBeNull();
    await press(FULL);
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(2);
    expect(field().props.value).toBe("");
  });

  it("gives one prompt for a double tap", async () => {
    let finish: (r: LocalAuthentication.LocalAuthenticationResult) => void = () => {};
    auth.authenticateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const r = rig();
    await render(menu(r));
    const row = screen.getByRole("button", { name: FULL });
    await fireEvent.press(row);
    await fireEvent.press(row);
    await act(async () => finish({ success: true }));
    expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
  });

  it("arms nothing if the menu closed while Face ID was up", async () => {
    let finish: (r: LocalAuthentication.LocalAuthenticationResult) => void = () => {};
    auth.authenticateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await hear(CATALOG);
    const r = rig();
    await render(header(r));
    await openMenu();
    await fireEvent.press(screen.getByRole("button", { name: FULL }));
    await flush(0);
    await act(async () => screen.getByTestId("menu").props.onRequestClose());
    await openMenu();
    await act(async () => finish({ success: true }));
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("sends nothing if the session stopped taking commands while Face ID was up", async () => {
    let finish: (r: LocalAuthentication.LocalAuthenticationResult) => void = () => {};
    auth.authenticateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await hear(CATALOG);
    const r = rig();
    const view = await render(header(r));
    await openMenu();
    await fireEvent.press(screen.getByRole("button", { name: FULL }));
    await flush(0);
    await view.rerender(header(r, { live: false }));
    await act(async () => finish({ success: true }));
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("is disarmed when the desk changes the mode", async () => {
    const r = rig();
    const view = await render(menu(r));
    await press(FULL);
    expect(field()).toBeTruthy();
    await view.rerender(menu(r, { ...CATALOG, current_mode: "auto" }));
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
    await view.rerender(menu(r, CATALOG));
    expect(button("Turn on full access")).toBeNull();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("can be cancelled", async () => {
    const r = rig();
    await render(menu(r));
    await press(FULL);
    await press("Cancel full access");
    expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
    expect(r.send).not.toHaveBeenCalled();
  });

  it("armed before the link dropped, cannot be turned on while offline", async () => {
    const r = rig();
    const view = await render(menu(r));
    await press(FULL);
    await fireEvent.changeText(field(), "full access");
    await view.rerender(menu(r, CATALOG, true));
    const turnOn = screen.getByRole("button", { name: "Turn on full access" });
    expect(turnOn.props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(turnOn);
    expect(r.send).not.toHaveBeenCalled();
  });

  describe("leaving the app", () => {
    let listeners: ((state: string) => void)[] = [];
    beforeEach(() => {
      listeners = [];
      jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
        listeners.push(listener as (state: string) => void);
        return { remove: () => void (listeners = listeners.filter((l) => l !== listener)) } as ReturnType<typeof AppState.addEventListener>;
      });
    });
    afterEach(() => jest.restoreAllMocks());
    const change = (state: string) => act(async () => listeners.forEach((l) => l(state)));

    it("forgets a Face ID pass: back in the app, the words are not enough", async () => {
      const r = rig();
      await render(menu(r));
      await press(FULL);
      expect(field()).toBeTruthy();
      await change("background");
      await change("active");
      expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
      expect(r.send).not.toHaveBeenCalled();
    });

    it("a prompt still up when the app goes to the background arms nothing when it passes", async () => {
      let pass: () => void = () => {};
      auth.authenticateAsync.mockImplementationOnce(() => new Promise((resolve) => (pass = () => resolve({ success: true }))));
      const r = rig();
      await render(menu(r));
      await fireEvent.press(screen.getByRole("button", { name: FULL }));
      await change("inactive");
      await change("background");
      await act(async () => pass());
      await change("active");
      expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
      expect(r.send).not.toHaveBeenCalled();
    });

    it("asks for no Face ID while the app is not in front", async () => {
      const r = rig();
      await render(menu(r));
      const state = jest.replaceProperty(AppState, "currentState", "background");
      try {
        await fireEvent.press(screen.getByRole("button", { name: FULL }));
        await flush(0);
        expect(auth.authenticateAsync).not.toHaveBeenCalled();
        expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
      } finally {
        state.restore();
      }
    });

    it("forgets it on the app switcher too, but not while its own Face ID prompt is up", async () => {
      let pass: () => void = () => {};
      auth.authenticateAsync.mockImplementationOnce(() => new Promise((resolve) => (pass = () => resolve({ success: true }))));
      const r = rig();
      await render(menu(r));
      await fireEvent.press(screen.getByRole("button", { name: FULL }));
      await change("inactive"); // the system prompt itself
      await act(async () => pass());
      await change("active");
      expect(field()).toBeTruthy();
      await change("inactive");
      expect(screen.queryByLabelText("Type full access to confirm")).toBeNull();
      expect(r.send).not.toHaveBeenCalled();
    });
  });
});

describe("the model and mode menu at a large text size", () => {
  it("wraps a model's name rather than cutting it", async () => {
    await hear(CATALOG);
    await render(header(rig()));
    await openMenu();
    const menu = within(screen.getByTestId("menu-panel"));
    for (const name of ["Opus", "GPT", "Haiku"]) expect(menu.getByText(name).props.numberOfLines).toBeUndefined();
  });
});

