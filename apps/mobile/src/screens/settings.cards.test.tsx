// Route: app/settings.tsx
// Settings: its header and footer, and its cards (Machines, Notify me when, Face ID to allow, Live
// Activity, Encryption speed), with turning Face ID off, Unpair and Notifications.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";
import * as LocalAuthentication from "expo-local-authentication";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import * as ReactNative from "react-native";
import { Alert, AppState, Platform, StyleSheet, type AlertButton } from "react-native";

import Settings from "../../app/settings";
import { drawerStore, closeDrawer } from "../drawer";
import { tokenKeyOf } from "../fleet";
import { forgetSettings, loadSettings, saveSettings } from "../persist";
import { FakeLive } from "../testing/liveRig";
import { launch, pairedStorage } from "../testing/screenRig";
import { M } from "../testing/keys";
import { info } from "../testing/builders";
import { flush } from "../testing/ui";
import { light } from "../theme";

let mockConfig: { version?: string; extra?: { eas?: { projectId?: string } } } | null = { version: "4.5.6" };
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return mockConfig;
    },
  },
}));

// The real measurement takes seconds; its own test runs it (src/diagnostics/cryptoBench.test.ts).
const measured = () => ({ handshakeMs: 12.34, megabytesPerSecond: 45.67 });
let mockBench: () => { handshakeMs: number; megabytesPerSecond: number } = measured;
jest.mock("../diagnostics/cryptoBench", () => ({ runCryptoBench: () => mockBench() }));

const auth = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;
const notifications = Notifications as jest.Mocked<typeof Notifications>;

// `npm test` runs this file as iOS and as Android. A switch is found by its label on both: iOS's
// (`RCTSwitch`) carries the role `none`, so that React Native sets no accessibility traits over the
// native switch's own (which say "switch", and "dimmed" when it is disabled); Android's
// (`AndroidSwitch`) carries the role `switch`. Android's holds its state in `on` and `enabled` where
// iOS's holds `value` and `disabled`. A switch is found and read through these three;
// `fireEvent(…, "valueChange", …)` flips either.
type Host = ReturnType<typeof screen.getByLabelText>;
/** The role each platform's switch carries. */
const SWITCH_ROLE = Platform.OS === "ios" ? "none" : "switch";
/** The switch named `name`: by its label, and it must carry its platform's role. */
const switchNamed = (name: string): Host => {
  const found = screen.getByLabelText(name);
  if (found.props.accessibilityRole !== SWITCH_ROLE) throw new Error(`"${name}" is not a switch: its role is ${String(found.props.accessibilityRole)}`);
  return found;
};
/** Whether a switch is on. */
const isOn = (control: Host): unknown => control.props.value ?? control.props.on;
/** Whether a switch is disabled: iOS's `disabled`, or Android's `enabled` being false. */
const isDisabled = (control: Host): unknown => (Platform.OS === "ios" ? control.props.disabled : control.props.enabled === false);
/** `it` as iOS, `it.skip` as Android: for Live Activities, which are iOS's, and for a hit area
 * measured from iOS's switch, 51 by 31 points. */
const onIOS = Platform.OS === "ios" ? it : it.skip;
/** The Face ID card in the phone's own words: Android's say biometric unlock. */
const UNLOCK_CARD =
  Platform.OS === "ios"
    ? {
        title: "Face ID to allow",
        reason: "Turn off Face ID for allowing",
        body: "Allowing an agent's request asks for Face ID. Full access always asks.",
      }
    : {
        title: "Biometric unlock to allow",
        reason: "Turn off biometric unlock for allowing",
        body: "Allowing an agent's request asks for biometric unlock. Full access always asks.",
      };

beforeEach(async () => {
  await pairedStorage();
  auth.authenticateAsync.mockClear();
});
afterEach(() => {
  closeDrawer();
  jest.restoreAllMocks();
});

async function open() {
  const rig = await launch("/", { settings: Settings }, [info("live")]);
  await act(async () => router.push("/settings"));
  await flush();
  return rig;
}
const toggle = () => switchNamed(UNLOCK_CARD.title);
const turn = async (on: boolean) => {
  await fireEvent(toggle(), "valueChange", on);
  await flush();
};

describe("Settings", () => {
  it("shows the hub's host only and the device name", async () => {
    await open();
    expect(screen.getByText("relay.example.test")).toBeTruthy();
    expect(screen.queryByText(/wss:/)).toBeNull();
    expect(screen.getByText("Shubh's iPhone")).toBeTruthy();
  });

  it("ends with the footer, naming the app version from the app's config", async () => {
    await open();
    expect(
      screen.getByText("Octet v4.5.6 · reaches your Macs through a relay, end-to-end encrypted."),
    ).toBeTruthy();
  });

  it("leaves the version out of the footer when the config has none", async () => {
    mockConfig = null;
    await open();
    expect(screen.queryByText(/ v\d/)).toBeNull();
    expect(screen.getByText("Octet · reaches your Macs through a relay, end-to-end encrypted.")).toBeTruthy();
    mockConfig = { version: "4.5.6" };
  });

  it("has a header with ☰ and Settings, and ☰ opens the drawer", async () => {
    await open();
    expect(screen.getByText("Settings")).toBeTruthy();
    expect(drawerStore.getState().open).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Menu" }));
    expect(drawerStore.getState().open).toBe(true);
  });

  it("has three notched cards: Machines, Notify me when, and Face ID to allow", async () => {
    await open();
    expect(screen.getByText("Machines")).toBeTruthy();
    expect(screen.getByText("Notify me when")).toBeTruthy();
    // The title of the Face ID card, and (separately) the switch that is named for it.
    expect(screen.getAllByText(UNLOCK_CARD.title).length).toBeGreaterThanOrEqual(1);
    expect(switchNamed(UNLOCK_CARD.title)).toBeTruthy();
    expect(screen.getByText(UNLOCK_CARD.body)).toBeTruthy();
  });

  it("hands a tap to a button while the keyboard is up, so Save takes one tap, not two", async () => {
    await open();
    // The ScrollView the cards are in (the Sessions list under it in the stack has its own).
    let scroller = screen.getByRole("button", { name: "Rename mac" }).parent;
    while (scroller && scroller.type !== "RCTScrollView") scroller = scroller.parent;
    if (!scroller) throw new Error("Settings' cards are in no ScrollView");
    expect(scroller.props.keyboardShouldPersistTaps).toBe("handled");
  });

  it("lists the Mac with ● online while connected, and ○ asleep when not, with Rename and Unpair", async () => {
    const rig = await open();
    expect(screen.getByText("● mac")).toBeTruthy();
    expect(screen.getByText("online")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rename mac" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpair mac" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pair another machine" })).toBeTruthy();
    await act(async () => {
      rig.sockets.last.drop();
    });
    expect(screen.getByText("○ mac")).toBeTruthy();
    expect(screen.getByText("asleep")).toBeTruthy();
  });

  it("wraps a row at a large text size: what is on its right goes under it, and a name keeps at least 160 pt", async () => {
    await open();
    const look = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
    const name = screen.getByText("● mac");
    expect(look(name)).toMatchObject({ flexBasis: 0, flexGrow: 1, minWidth: 160 });
    expect(look(name.parent as never)).toMatchObject({ flexDirection: "row", flexWrap: "wrap", alignContent: "center" });
    // Rename and Unpair, and Save and Cancel, wrap too, never off the card's edge.
    expect(look(screen.getByRole("button", { name: "Rename mac" }).parent as never)).toMatchObject({ flexWrap: "wrap" });
    // Encryption speed: the words, then Measure under them once both do not fit.
    expect(look(screen.getByText("Not measured"))).toMatchObject({ flexBasis: 0, minWidth: 160 });
    expect(look(screen.getByText("Not measured").parent as never)).toMatchObject({ flexWrap: "wrap", alignContent: "center" });
  });

  it("has three notification switches: approval, a turn finishing and a session error, none with the old note", async () => {
    await open();
    for (const name of ["An action needs approval", "A turn finishes", "A session hits an error"]) {
      expect(switchNamed(name)).toBeTruthy();
    }
    expect(screen.queryByText("Coming with the next hub update")).toBeNull();
    expect(switchNamed("A turn finishes").props.accessibilityHint).toBeUndefined();
  });

  it("says a Notify switch is off-limits to a screen reader while the build has no EAS project id", async () => {
    await open();
    for (const name of ["An action needs approval", "A turn finishes", "A session hits an error"]) {
      expect(isDisabled(switchNamed(name))).toBe(true);
      // A role of its own made React Native set the iOS switch's traits, which then never said
      // "dimmed"; with `none` the native switch's own traits stand.
      expect(switchNamed(name).props.accessibilityRole).toBe(SWITCH_ROLE);
      expect(switchNamed(name).props.accessibilityState).toEqual(expect.objectContaining({ disabled: true, checked: false }));
    }
    expect(toggle().props.accessibilityState).toEqual(expect.objectContaining({ disabled: false, checked: true }));
  });

  it("draws a dimmed switch's off track in the muted ink in light mode, so it shows on the card", async () => {
    jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("light");
    await open();
    /** What shows of the off track: on iOS the switch's background (`ios_backgroundColor`: its
     * `tintColor` is only an outline the off track shrinks into), on Android `trackColorForFalse`. */
    const offTrack = (name: string): unknown => {
      const props = switchNamed(name).props as { style?: unknown; trackColorForFalse?: unknown };
      if (ReactNative.Platform.OS === "android") return props.trackColorForFalse;
      return (StyleSheet.flatten(props.style as never) as { backgroundColor?: unknown }).backgroundColor;
    };
    expect(offTrack("A turn finishes")).toBe(light.muted);
    // An enabled switch keeps the system's own off track (iOS) or the edge colour (Android).
    expect(offTrack(UNLOCK_CARD.title)).toBe(ReactNative.Platform.OS === "android" ? light.edge : undefined);
  });

  it("shows each switch from the saved kinds, and all off while notifications are off", async () => {
    mockConfig = { extra: { eas: { projectId: "11111111-2222-3333-4444-555555555555" } } };
    await saveSettings({ notifications: true, pushKinds: { approvals: false, errors: true, turns: true } });
    await open();
    expect(isOn(switchNamed("An action needs approval"))).toBe(false);
    expect(isOn(switchNamed("A session hits an error"))).toBe(true);
    expect(isOn(switchNamed("A turn finishes"))).toBe(true);
    expect(isDisabled(switchNamed("A turn finishes"))).toBeFalsy();
    mockConfig = { version: "4.5.6" };
  });

  it("has Face ID to allow on by default", async () => {
    await open();
    expect(isOn(toggle())).toBe(true);
  });

  it("shows what was saved", async () => {
    await saveSettings({ faceId: false });
    await open();
    expect(isOn(toggle())).toBe(false);
  });

  it("draws its cards with the defaults when the settings cannot be read, and the saved ones once they can", async () => {
    await saveSettings({ faceId: false });
    await launch("/", { settings: Settings }, [info("live")]);
    forgetSettings(); // the app has read them; this screen's read is a fresh one, and it fails
    jest.spyOn(AsyncStorage, "getItem").mockRejectedValueOnce(new Error("locked"));
    await act(async () => router.push("/settings"));
    await flush();
    expect(screen.getByText("Machines")).toBeTruthy();
    expect(screen.getByText("Notify me when")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpair mac" })).toBeTruthy();
    expect(isOn(toggle())).toBe(true); // the default: what was saved (off) is unknown
    // A write that goes through is the truth from then on.
    await act(async () => void (await saveSettings({ faceId: false })));
    await flush();
    expect(isOn(toggle())).toBe(false);
  });

  describe("turning Face ID off", () => {
    it("asks for biometrics first and then saves it off", async () => {
      await open();
      await turn(false);
      expect(auth.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ promptMessage: UNLOCK_CARD.reason }));
      expect(isOn(toggle())).toBe(false);
      expect((await loadSettings()).faceId).toBe(false);
    });

    it("stays on, and saved on, when biometrics fail", async () => {
      auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: "user_cancel" } as never);
      await open();
      await turn(false);
      expect(isOn(toggle())).toBe(true);
      expect((await loadSettings()).faceId).toBe(true);
    });

    it("saves it off when the phone has no biometrics: the user cannot use Face ID anyway", async () => {
      auth.isEnrolledAsync.mockResolvedValueOnce(false);
      await open();
      await turn(false);
      expect(auth.authenticateAsync).not.toHaveBeenCalled();
      expect(isOn(toggle())).toBe(false);
      expect((await loadSettings()).faceId).toBe(false);
    });

    it("gives one prompt for a double flip", async () => {
      let finish: (r: LocalAuthentication.LocalAuthenticationResult) => void = () => {};
      auth.authenticateAsync.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      await open();
      await fireEvent(toggle(), "valueChange", false);
      await fireEvent(toggle(), "valueChange", false);
      await act(async () => finish({ success: true }));
      expect(auth.authenticateAsync).toHaveBeenCalledTimes(1);
    });
  });

  it("turning it on never asks", async () => {
    await saveSettings({ faceId: false });
    await open();
    await turn(true);
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
    expect(isOn(toggle())).toBe(true);
    expect((await loadSettings()).faceId).toBe(true);
  });

  it("keeps the old setting and says so when it cannot be saved", async () => {
    await open();
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    await turn(false);
    expect(isOn(toggle())).toBe(true);
    expect(screen.getByText("Couldn't save that setting")).toBeTruthy();
  });

  describe("Unpair", () => {
    const confirm = () => {
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      return alert;
    };
    const buttons = (alert: jest.SpyInstance): AlertButton[] => (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];

    it("asks first, in these words, with a destructive Unpair", async () => {
      const alert = confirm();
      await open();
      await fireEvent.press(screen.getByRole("button", { name: "Unpair mac" }));
      expect(alert).toHaveBeenCalledTimes(1);
      expect(alert.mock.calls[0]?.[0]).toBe("Unpair mac?");
      expect(alert.mock.calls[0]?.[1]).toBe("Its sessions leave this phone.");
      expect(buttons(alert).map((b) => [b.text, b.style])).toEqual([
        ["Cancel", "cancel"],
        ["Unpair", "destructive"],
      ]);
      expect(await SecureStore.getItemAsync(tokenKeyOf(M))).not.toBeNull(); // nothing yet
    });

    it("Cancel changes nothing", async () => {
      const alert = confirm();
      const rig = await open();
      await fireEvent.press(screen.getByRole("button", { name: "Unpair mac" }));
      await act(async () => buttons(alert)[0]?.onPress?.());
      expect(await SecureStore.getItemAsync(tokenKeyOf(M))).not.toBeNull();
      expect(rig.hub.snapshot().status).toBe("paired");
      expect(rig.view.getPathname()).toBe("/settings");
    });

    it("Unpair clears the token, the hub address and the cursors, and shows Pair", async () => {
      const alert = confirm();
      const rig = await open();
      await fireEvent.press(screen.getByRole("button", { name: "Unpair mac" }));
      await act(async () => {
        buttons(alert)[1]?.onPress?.();
      });
      await flush();
      expect(await SecureStore.getItemAsync(tokenKeyOf(M))).toBeNull();
      expect((await loadSettings()).pairings).toEqual([]);
      expect(rig.hub.snapshot()).toEqual({ status: "unpaired", notice: null, offer: false, macs: [], notices: [] });
      expect(await screen.findByText("Scan the code from octet pair")).toBeTruthy();
      expect(rig.view.getPathname()).toBe("/pair");
      expect(screen.queryByText(/unpaired on/)).toBeNull();
    });
  });

  onIOS("gives the Face ID switch a 44-point hit area", async () => {
    await open();
    const slop = toggle().props.hitSlop as { top: number; bottom: number; left: number; right: number };
    // The native switch is 51 by 31 points.
    expect(31 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
    expect(51 + slop.left + slop.right).toBeGreaterThanOrEqual(44);
  });

  it("sizes its controls for a thumb", async () => {
    await open();
    const style = (el: { props: { style?: unknown } }) => (Array.isArray(el.props.style) ? el.props.style : [el.props.style]).flat();
    const unpair = screen.getByRole("button", { name: "Unpair mac" });
    expect(Math.max(...style(unpair).map((s: { minHeight?: number } | undefined) => s?.minHeight ?? 0))).toBeGreaterThanOrEqual(44);
  });

  describe("Notifications", () => {
    const PROJECT = "11111111-2222-3333-4444-555555555555";
    const NO_ID = "Notifications need this app's EAS project id. See the README.";
    const switchOf = () => switchNamed("An action needs approval");
    const registered = (rig: Awaited<ReturnType<typeof open>>) => rig.sockets.last.commandsOf("register_push");
    const reply = async (rig: Awaited<ReturnType<typeof open>>, frame: object) => {
      await act(async () => {
        const last = registered(rig).at(-1);
        rig.sockets.last.receive({ req: last?.req, ...frame });
        jest.advanceTimersByTime(60);
      });
    };
    const flip = async (on: boolean) => {
      await fireEvent(switchOf(), "valueChange", on);
      await flush();
    };
    beforeEach(() => {
      notifications.requestPermissionsAsync.mockClear();
      notifications.getExpoPushTokenAsync.mockClear();
    });
    afterEach(() => {
      mockConfig = { version: "4.5.6" };
    });

    it("is off, disabled and explained when the app has no EAS project id; flipping it asks nothing", async () => {
      const rig = await open();
      expect(isOn(switchOf())).toBe(false);
      expect(isDisabled(switchOf())).toBe(true);
      expect(screen.getByText(NO_ID)).toBeTruthy();
      await flip(true);
      expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
      expect(registered(rig)).toHaveLength(0);
    });

    it("shows what was saved, and is enabled with a project id", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      await saveSettings({ notifications: true });
      await open();
      expect(isOn(switchOf())).toBe(true);
      expect(isDisabled(switchOf())).toBeFalsy();
      expect(screen.queryByText(NO_ID)).toBeNull();
    });

    it("on, granted: asks permission, registers the token, and the switch stays on once the Mac answers", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      const rig = await open();
      await flip(true);
      expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
      expect(notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: PROJECT });
      expect(registered(rig)).toEqual([expect.objectContaining({ token: "ExponentPushToken[abc-123_XYZ]" })]);
      await reply(rig, { type: "ack", message: "Notifications on" });
      expect(isOn(switchOf())).toBe(true);
      expect((await loadSettings()).notifications).toBe(true);
    });

    it("on, denied: says so in the phone's words and the switch stays off", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      notifications.requestPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: "denied" } as never);
      const rig = await open();
      await flip(true);
      expect(screen.getByText("Notifications are off for Octet in the phone's settings.")).toBeTruthy();
      expect(isOn(switchOf())).toBe(false);
      expect(registered(rig)).toHaveLength(0);
      expect((await loadSettings()).notifications).toBe(false);
    });

    it("on, refused by the Mac: shows its words here and stays off", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      const rig = await open();
      await flip(true);
      await reply(rig, { type: "refused", code: "invalid", reason: "Bad token" });
      expect(screen.getByText("Bad token")).toBeTruthy();
      expect(isOn(switchOf())).toBe(false);
    });

    it("off, with nothing else on: sends a null token and saves it off, with no biometrics", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      await saveSettings({ notifications: true, pushKinds: { approvals: true, errors: false, turns: false } });
      const rig = await open();
      await reply(rig, { type: "ack", message: "Notifications on" }); // the registration made at ready
      await flip(false);
      expect(registered(rig).at(-1)).toMatchObject({ token: null });
      await reply(rig, { type: "ack", message: "Notifications off" });
      expect(isOn(switchOf())).toBe(false);
      expect((await loadSettings()).notifications).toBe(false);
      expect(auth.authenticateAsync).not.toHaveBeenCalled();
    });

    it("shows a refusal of the registration made at ready here, and not as a modal", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
      await saveSettings({ notifications: true });
      const rig = await open();
      await reply(rig, { type: "refused", code: "invalid", reason: "Expo says no" });
      expect(screen.getByText("Expo says no")).toBeTruthy();
      expect(alert).not.toHaveBeenCalled();
    });

    it("while it works the switch is off-limits and says what it is doing", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      const rig = await open();
      await flip(true);
      expect(screen.getByText("Turning on…")).toBeTruthy();
      expect(isDisabled(switchOf())).toBe(true);
      await reply(rig, { type: "ack", message: "Notifications on" });
      expect(screen.queryByText("Turning on…")).toBeNull();
      expect(isDisabled(switchOf())).toBeFalsy();
      await flip(false);
      expect(screen.getByText("Turning off…")).toBeTruthy();
      await reply(rig, { type: "ack", message: "Notifications off" });
      expect(screen.queryByText("Turning off…")).toBeNull();
    });

    it("off with the Mac out of reach: the switch does not move, and says so", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      await saveSettings({ notifications: true });
      const rig = await open();
      await reply(rig, { type: "ack", message: "Notifications on" });
      await act(async () => rig.sockets.last.drop());
      await flip(false);
      await act(async () => {
        rig.clock.advance(8_000);
      });
      await flush();
      expect(screen.getByText("Can't reach your Mac")).toBeTruthy();
      expect(isOn(switchOf())).toBe(true);
      expect((await loadSettings()).notifications).toBe(true);
    });

    describe("each kind", () => {
      const NAMES = {
        approvals: "An action needs approval",
        errors: "A session hits an error",
        turns: "A turn finishes",
      } as const;
      const kindSwitch = (kind: keyof typeof NAMES) => switchNamed(NAMES[kind]);
      const flipKind = async (kind: keyof typeof NAMES, on: boolean) => {
        await fireEvent(kindSwitch(kind), "valueChange", on);
        await flush();
      };
      const live = async (kinds = { approvals: true, errors: true, turns: false }) => {
        mockConfig = { extra: { eas: { projectId: PROJECT } } };
        await saveSettings({ notifications: true, pushKinds: kinds });
        const rig = await open();
        await reply(rig, { type: "ack", message: "Notifications on" }); // the registration made at ready
        return rig;
      };

      it.each([
        ["approvals", false, { approvals: false, errors: true, turns: false }],
        ["errors", false, { approvals: true, errors: false, turns: false }],
        ["turns", true, { approvals: true, errors: true, turns: true }],
      ] as const)("%s switched to %s sends the token with all three kinds, and moves on the Mac's ack", async (kind, on, kinds) => {
        const rig = await live();
        await flipKind(kind, on);
        expect(registered(rig).at(-1)).toMatchObject({ token: "ExponentPushToken[abc-123_XYZ]", kinds });
        expect(isOn(kindSwitch(kind))).toBe(!on); // not before the Mac says so
        await reply(rig, { type: "ack", message: "Notifications on" });
        expect(isOn(kindSwitch(kind))).toBe(on);
        expect((await loadSettings()).pushKinds).toEqual(kinds);
        expect((await loadSettings()).notifications).toBe(true);
      });

      it("shows its working words, and every switch waits meanwhile", async () => {
        const rig = await live();
        await flipKind("turns", true);
        expect(screen.getByText("Turning on…")).toBeTruthy();
        for (const kind of ["approvals", "errors", "turns"] as const) expect(isDisabled(kindSwitch(kind))).toBe(true);
        await reply(rig, { type: "ack", message: "Notifications on" });
        expect(screen.queryByText("Turning on…")).toBeNull();
        await flipKind("turns", false);
        expect(screen.getByText("Turning off…")).toBeTruthy();
        await reply(rig, { type: "ack", message: "Notifications on" });
        expect(screen.queryByText("Turning off…")).toBeNull();
      });

      it("a refusal puts the switch back and shows the Mac's words", async () => {
        const rig = await live();
        await flipKind("turns", true);
        await reply(rig, { type: "refused", code: "invalid", reason: "Bad kinds" });
        expect(screen.getByText("Bad kinds")).toBeTruthy();
        expect(isOn(kindSwitch("turns"))).toBe(false);
        expect((await loadSettings()).pushKinds).toEqual({ approvals: true, errors: true, turns: false });
      });

      it("offline, the switch does not move, and says so", async () => {
        const rig = await live();
        await act(async () => rig.sockets.last.drop());
        await flipKind("turns", true);
        await act(async () => {
          rig.clock.advance(8_000);
        });
        await flush();
        expect(screen.getByText("Can't reach your Mac")).toBeTruthy();
        expect(isOn(kindSwitch("turns"))).toBe(false);
        expect((await loadSettings()).pushKinds).toEqual({ approvals: true, errors: true, turns: false });
      });

      it("the last one turned off sends a null token and puts every switch off", async () => {
        const rig = await live({ approvals: true, errors: false, turns: false });
        await flipKind("approvals", false);
        expect(registered(rig).at(-1)).toMatchObject({ token: null });
        await reply(rig, { type: "ack", message: "Notifications off" });
        for (const kind of ["approvals", "errors", "turns"] as const) expect(isOn(kindSwitch(kind))).toBe(false);
        expect((await loadSettings()).notifications).toBe(false);
      });

      it("one turned on while notifications are off turns them on, through the permission flow, with the defaults plus that kind", async () => {
        mockConfig = { extra: { eas: { projectId: PROJECT } } };
        const rig = await open();
        for (const kind of ["approvals", "errors", "turns"] as const) expect(isOn(kindSwitch(kind))).toBe(false);
        await flipKind("turns", true);
        expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(registered(rig)).toEqual([
          expect.objectContaining({ token: "ExponentPushToken[abc-123_XYZ]", kinds: { approvals: true, errors: true, turns: true } }),
        ]);
        await reply(rig, { type: "ack", message: "Notifications on" });
        for (const kind of ["approvals", "errors", "turns"] as const) expect(isOn(kindSwitch(kind))).toBe(true);
        expect((await loadSettings()).notifications).toBe(true);
      });

      it("is disabled, with the project-id words, when the app has no EAS project id", async () => {
        await open();
        for (const kind of ["approvals", "errors", "turns"] as const) expect(isDisabled(kindSwitch(kind))).toBe(true);
        expect(screen.getByText(NO_ID)).toBeTruthy();
      });

      onIOS("has the switch role, a label and a 44-point hit area on the new switches", async () => {
        await live();
        for (const kind of ["errors", "turns"] as const) {
          const slop = kindSwitch(kind).props.hitSlop as { top: number; bottom: number; left: number; right: number };
          expect(31 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
        }
      });
    });

    onIOS("has a label, the switch role and a 44-point hit area", async () => {
      mockConfig = { extra: { eas: { projectId: PROJECT } } };
      await open();
      const slop = switchOf().props.hitSlop as { top: number; bottom: number; left: number; right: number };
      expect(31 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
      expect(51 + slop.left + slop.right).toBeGreaterThanOrEqual(44);
    });
  });
});

describe("Settings › Live Activity", () => {
  const island = () => screen.queryByLabelText("Live Activity");

  async function openWith(api?: FakeLive) {
    const rig = await launch("/", { settings: Settings }, [info("live")], api ? { live: api } : {});
    await act(async () => router.push("/settings"));
    await flush();
    return rig;
  }

  it("is not there where Live Activities are not supported (Android, Expo Go, jest)", async () => {
    await openWith();
    expect(island()).toBeNull();
    expect(screen.queryByText("Live Activity")).toBeNull();
  });

  onIOS("is there, and on, where they are", async () => {
    await openWith(new FakeLive());
    expect(island()?.props.value).toBe(true);
    const slop = island()?.props.hitSlop as { top: number; bottom: number };
    expect(31 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
  });

  onIOS("follows the phone's own setting: it goes when Live Activities are turned off for Octet, and comes back", async () => {
    let changeAppState: (state: string) => void = () => {};
    jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
      changeAppState = listener as (state: string) => void;
      return { remove: jest.fn() };
    });
    const api = new FakeLive();
    await openWith(api);
    expect(island()).not.toBeNull();
    await act(async () => changeAppState("background"));
    api.supported = false;
    await act(async () => changeAppState("active"));
    await flush();
    expect(island()).toBeNull();
    await act(async () => changeAppState("background"));
    api.supported = true;
    await act(async () => changeAppState("active"));
    await flush();
    expect(island()).not.toBeNull();
  });

  onIOS("off ends the activity, tells the Mac to forget the tokens and empties the widget's entries; on registers again", async () => {
    const api = new FakeLive();
    const rig = await openWith(api);
    await act(async () => api.pushToStartToken("ab12"));
    await flush();
    const socket = rig.sockets.last;
    expect(socket.commandsOf("register_activity")).toEqual([expect.objectContaining({ start_token: "ab12" })]);
    await act(async () => socket.receive({ type: "ack", req: socket.commandsOf("register_activity")[0]?.req, message: "Activity registered" }));

    await fireEvent(switchNamed("Live Activity"), "valueChange", false);
    await flush();
    expect(island()?.props.value).toBe(false);
    expect((await loadSettings()).liveActivity).toBe(false);
    expect(api.of("end")).toHaveLength(1);
    expect(api.of("setEntries").at(-1)?.arg).toEqual({});
    expect(socket.commandsOf("clear_activity")).toHaveLength(1);

    await fireEvent(switchNamed("Live Activity"), "valueChange", true);
    await flush();
    expect(island()?.props.value).toBe(true);
    expect((await loadSettings()).liveActivity).toBe(true);
    expect(socket.commandsOf("register_activity")).toHaveLength(2);
  });
});

describe("Settings › Encryption speed", () => {
  const measure = () => screen.getByRole("button", { name: "Measure encryption speed" });

  it("is not measured until asked, then shows the handshake time and the rate", async () => {
    await open();
    expect(screen.getByText("Encryption speed")).toBeTruthy();
    expect(screen.getByText("Not measured")).toBeTruthy();
    await act(async () => fireEvent.press(measure()));
    expect(screen.getByText("Measuring…")).toBeTruthy();
    expect(measure().props.accessibilityState).toMatchObject({ disabled: true });
    await flush();
    expect(screen.getByText("Handshake 12.3 ms · 45.7 MiB/s")).toBeTruthy();
    expect(measure().props.accessibilityState).toMatchObject({ disabled: false });
  });

  it("says so when the measurement fails", async () => {
    mockBench = () => {
      throw new Error("the measured handshake failed");
    };
    await open();
    await act(async () => fireEvent.press(measure()));
    await flush();
    expect(screen.getByText("Could not measure")).toBeTruthy();
    mockBench = measured;
  });
});
