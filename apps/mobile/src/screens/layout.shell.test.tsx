// Route: app/_layout.tsx
// The app's shell: the screen a paired or unpaired phone opens on, the link across the app's
// lifecycle, the root view behind the screens, and notification taps routed to their session.
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import * as SplashScreen from "expo-splash-screen";
import * as SystemUI from "expo-system-ui";
import * as ReactNative from "react-native";
import { AppState, Text } from "react-native";

import RootLayout from "../../app/_layout";
import Pair from "../../app/pair";
import { Sockets, channelOf, pairLinkTo, pairingOf } from "../testing/fakes";
import { fromHex } from "../client/link";
import { newKeyPair } from "../client/noise";
import { FleetContext, Fleet, TOKEN_KEY, tokenKeyOf, unpairedNotice } from "../fleet";
import { drawerScreen } from "../drawer";
import { saveSettings } from "../persist";
import { createOctetStore, octetStore } from "../store";
import { dark, light } from "../theme";
import { M, k, sessionPath } from "../testing/keys";
import { TOKEN } from "../testing/builders";
import { mount } from "../testing/screenRig";

jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false, canAskAgain: false, status: "denied" }, jest.fn()],
}));

// The shell calls `drawerScreen` once per render while paired: counting its calls counts the
// shell's renders.
jest.mock("../drawer", () => {
  const actual = jest.requireActual<typeof import("../drawer")>("../drawer");
  return { ...actual, drawerScreen: jest.fn(actual.drawerScreen) };
});

let mockProject: string | undefined;
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { extra: { eas: { projectId: mockProject } } };
    },
  },
}));

const n = Notifications as jest.Mocked<typeof Notifications>;
const LINK = pairLinkTo("mac", "ab".repeat(32), { relay: "relay.example.test" });

let changeAppState: (state: string) => void = () => {};

beforeEach(async () => {
  mockProject = undefined;
  await AsyncStorage.clear();
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(tokenKeyOf(M));
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    changeAppState = listener as (state: string) => void;
    return { remove: jest.fn() };
  });
});

afterEach(() => jest.restoreAllMocks());

const ROUTES = {
  index: () => <Text>Sessions list</Text>,
  "session/[id]": () => null,
  usage: () => <Text>Usage x</Text>,
};

async function launch(opts: { paired?: boolean } = {}) {
  if (opts.paired) {
    await SecureStore.setItemAsync(tokenKeyOf(M), TOKEN);
    await saveSettings({ pairings: [pairingOf(M, "mac", "relay.example.test")] });
  }
  // The app's store: the screens read each Mac's link from it.
  octetStore.getState().reset();
  return mount("/", ROUTES, { newKey: () => newKeyPair(() => fromHex(TOKEN) ?? new Uint8Array(32)) });
}

/** Walks the connection to ready: hello, welcome. */
async function connected({ sockets }: { sockets: Sockets }): Promise<void> {
  await act(async () => {
    sockets.last.open();
    sockets.last.receive({ type: "welcome", device: "iPhone" });
  });
}

describe("the app shell", () => {
  it("opens on Pair without a key", async () => {
    const { sockets } = await launch();
    expect(await screen.findByText("Scan the code from octet pair")).toBeTruthy();
    expect(screen.queryByText("Sessions list")).toBeNull();
    expect(sockets.all).toHaveLength(0);
  });

  it("a link to Usage before pairing lands on Pair, not Usage", async () => {
    const sockets = new Sockets();
    const hub = new Fleet({ factory: () => sockets.factory, store: createOctetStore(), platform: "ios" });
    const Layout = () => (
      <FleetContext.Provider value={hub}>
        <RootLayout />
      </FleetContext.Provider>
    );
    const view = renderRouter(
      { _layout: Layout, index: () => <Text>Sessions list</Text>, pair: Pair, "session/[id]": () => null, recent: () => null, new: () => null, settings: () => null, usage: () => <Text>Usage x</Text>, changes: () => null },
      { initialUrl: "/usage?id=x" },
    );
    await view;
    expect(await screen.findByText("Scan the code from octet pair")).toBeTruthy();
    expect(screen.queryByText("Usage x")).toBeNull();
  });

  it("a link to a session before pairing lands on Pair, not the session", async () => {
    const sockets = new Sockets();
    const hub = new Fleet({ factory: () => sockets.factory, store: createOctetStore(), platform: "ios" });
    const Layout = () => (
      <FleetContext.Provider value={hub}>
        <RootLayout />
      </FleetContext.Provider>
    );
    const view = renderRouter(
      { _layout: Layout, index: () => <Text>Sessions list</Text>, pair: Pair, "session/[id]": () => <Text>Session x</Text>, recent: () => null, new: () => null, settings: () => null, usage: () => <Text>Usage x</Text>, changes: () => null },
      { initialUrl: sessionPath("x") },
    );
    await view;
    expect(await screen.findByText("Scan the code from octet pair")).toBeTruthy();
    expect(screen.queryByText("Session x")).toBeNull();
    expect(view.getPathname()).toBe("/pair");
    expect(sockets.all).toHaveLength(0);
  });

  it("opens on Sessions with a key, and connects once", async () => {
    const { sockets } = await launch({ paired: true });
    expect(await screen.findByText("Sessions list")).toBeTruthy();
    expect(screen.queryByText("Scan the code from octet pair")).toBeNull();
    expect(sockets.all).toHaveLength(1);
  });

  it("a link's state changing does not render the shell again", async () => {
    const { sockets, clock } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    const renders = () => jest.mocked(drawerScreen).mock.calls.length;
    const before = renders();
    expect(before).toBeGreaterThan(0);
    await act(async () => {
      sockets.last.drop(); // offline
      clock.advance(500); // connecting again
    });
    await act(async () => {
      sockets.last.open(); // authenticating
      sockets.last.receive({ type: "welcome", device: "iPhone" }); // ready
    });
    expect(renders()).toBe(before);
  });

  it("a paired phone can open Pair to add a Mac, and the Mac it has stays paired", async () => {
    const { sockets } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    await act(async () => router.push("/pair?add=1"));
    expect(await screen.findByText("Pair another machine")).toBeTruthy();
    expect(screen.getByText("● mac")).toBeTruthy();
    expect(sockets.last.closed).toBe(false);
  });

  it("pairing goes to Sessions and says hello with the new key on a connection of its own", async () => {
    const { sockets } = await launch();
    await fireEvent.changeText(await screen.findByLabelText("Pairing link"), LINK);
    await fireEvent.press(screen.getByRole("button", { name: "Pair" }));
    sockets.last.open();
    const [command] = sockets.last.commandsOf("pair");
    sockets.last.receive({ type: "paired", req: command?.req, device: "iPhone", name: "mac" });
    expect(await screen.findByText("Sessions list")).toBeTruthy();
    expect(await SecureStore.getItemAsync(tokenKeyOf(M))).toBe(TOKEN);
    await act(async () => sockets.last.open());
    expect(sockets.last.commandsOf("hello")).toEqual([{ v: 1, type: "hello", req: expect.any(Number) }]);
  });

  it("closes the socket in the background and connects again in the foreground", async () => {
    const { sockets, clock } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    const first = sockets.last;
    await act(async () => changeAppState("inactive"));
    expect(first.closed).toBe(false); // a Face ID prompt must not drop the link
    await act(async () => changeAppState("background"));
    expect(first.closed).toBe(true);
    expect(clock.pending).toBe(0); // no timer runs in the background
    await act(async () => changeAppState("active"));
    expect(sockets.all).toHaveLength(2);
    expect(sockets.last.closed).toBe(false);
  });

  it("clears the notifications it left in the tray each time the app comes to the foreground", async () => {
    const { sockets } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    n.dismissAllNotificationsAsync.mockClear();
    await act(async () => changeAppState("inactive"));
    await act(async () => changeAppState("background"));
    expect(n.dismissAllNotificationsAsync).not.toHaveBeenCalled();
    await act(async () => changeAppState("active"));
    expect(n.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
    // One that cannot be cleared is no reason to stop: the app still connects.
    n.dismissAllNotificationsAsync.mockRejectedValueOnce(new Error("no native module"));
    await act(async () => changeAppState("background"));
    await act(async () => changeAppState("active"));
    expect(n.dismissAllNotificationsAsync).toHaveBeenCalledTimes(2);
    expect(sockets.last.closed).toBe(false);
  });

  it("revoked_unpairs: the Mac revoking the phone deletes the token and shows Pair with the reason", async () => {
    const { sockets } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    await act(async () => {
      sockets.last.receive({ type: "refused", req: 0, reason: "This device was revoked", code: "revoked" });
    });
    expect(await screen.findByText("Scan the code from octet pair")).toBeTruthy();
    expect(screen.getByText(unpairedNotice("mac"))).toBeTruthy();
    expect(screen.queryByText("Sessions list")).toBeNull();
    expect(await SecureStore.getItemAsync(tokenKeyOf(M))).toBeNull();
  });

  it("a network drop leaves the user on Sessions with the token kept", async () => {
    const { sockets, clock } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    await act(async () => {
      sockets.last.drop();
      clock.advance(60_000);
    });
    expect(screen.getByText("Sessions list")).toBeTruthy();
    expect(await SecureStore.getItemAsync(tokenKeyOf(M))).toBe(TOKEN);
    await waitFor(() => expect(screen.queryByText(unpairedNotice("mac"))).toBeNull());
  });

  describe("the root view behind the screens (Android's, and iOS's under a sheet)", () => {
    it("takes the dark theme's background", async () => {
      jest.mocked(SystemUI.setBackgroundColorAsync).mockClear();
      jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("dark");
      await launch();
      await screen.findByText("Scan the code from octet pair");
      expect(SystemUI.setBackgroundColorAsync).toHaveBeenLastCalledWith(dark.bg);
    });

    it("takes the light theme's background", async () => {
      jest.mocked(SystemUI.setBackgroundColorAsync).mockClear();
      jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("light");
      await launch();
      await screen.findByText("Scan the code from octet pair");
      expect(SystemUI.setBackgroundColorAsync).toHaveBeenLastCalledWith(light.bg);
    });
  });
});

describe("notifications", () => {
  const tap = (data: unknown, id = "n1") =>
    ({ notification: { request: { identifier: id, content: { data } } } }) as never;
  const listener = () => n.addNotificationResponseReceivedListener.mock.calls[0]?.[0];
  const SESSION = "4821-1790000000";
  /** What the hub's pushes name their Mac by: its channel id. */
  const MAC = channelOf("mac");

  it("is configured at start-up: nothing shows in the foreground, and the splash lifts once the state is known", async () => {
    await launch({ paired: true });
    await screen.findByText("Sessions list");
    expect(n.setNotificationHandler).toHaveBeenCalledTimes(1);
    expect(SplashScreen.hideAsync).toHaveBeenCalled();
  });

  it("keeps the splash up while the saved pairing is being read", async () => {
    // A saved pairing whose key the keychain is still reading.
    await saveSettings({ pairings: [pairingOf(M, "mac", "relay.example.test")] });
    const sockets = new Sockets();
    const hub = new Fleet({
      factory: () => sockets.factory,
      store: createOctetStore(),
      platform: "ios",
      keychain: { get: () => new Promise(() => {}), set: async () => {}, delete: async () => {} },
    });
    const Layout = () => (
      <FleetContext.Provider value={hub}>
        <RootLayout />
      </FleetContext.Provider>
    );
    await renderRouter({ _layout: Layout, index: () => null, pair: Pair });
    expect(SplashScreen.hideAsync).not.toHaveBeenCalled();
  });

  it("a tap while paired opens that session", async () => {
    const { sockets, view } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    await act(async () => listener()?.(tap({ session: SESSION, mac: MAC })));
    expect(view.getPathname()).toBe(`/session/${k(SESSION)}`);
  });

  it("a tap for a session already in the stack goes back to it: no second copy", async () => {
    const { sockets, view } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await connected({ sockets });
    await act(async () => router.push(sessionPath(SESSION)));
    await act(async () => router.push("/settings"));
    await act(async () => listener()?.(tap({ session: SESSION, mac: MAC })));
    expect(view.getPathname()).toBe(`/session/${k(SESSION)}`);
    await act(async () => router.back());
    expect(view.getPathname()).toBe("/");
    expect(router.canGoBack()).toBe(false);
  });

  it("a tap while unpaired goes to Pair", async () => {
    const { view } = await launch();
    await screen.findByText("Scan the code from octet pair");
    await act(async () => listener()?.(tap({ session: SESSION, mac: MAC })));
    expect(view.getPathname()).toBe("/pair");
  });

  it("a tap with bad data goes to Sessions and opens no session", async () => {
    const { view } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    await act(async () => router.push("/settings"));
    expect(view.getPathname()).toBe("/settings");
    await act(async () => listener()?.(tap({ session: "../../settings" })));
    expect(view.getPathname()).toBe("/");
  });

  it("a cold start from a tap opens the session once the app knows it is paired", async () => {
    n.getLastNotificationResponse.mockReturnValue(tap({ session: SESSION, mac: MAC }));
    const { view } = await launch({ paired: true });
    await waitFor(() => expect(view.getPathname()).toBe(`/session/${k(SESSION)}`));
  });

  it("a cold start from a tap while unpaired lands on Pair", async () => {
    n.getLastNotificationResponse.mockReturnValue(tap({ session: SESSION, mac: MAC }));
    const { view } = await launch();
    await screen.findByText("Scan the code from octet pair");
    expect(view.getPathname()).toBe("/pair");
  });

  it("a cold start tap with bad data lands on Sessions", async () => {
    n.getLastNotificationResponse.mockReturnValue(tap({}));
    const { view } = await launch({ paired: true });
    await screen.findByText("Sessions list");
    expect(view.getPathname()).toBe("/");
  });

  it("a cold start's tap is opened once, however often the shell mounts", async () => {
    let last: unknown = tap({ session: SESSION, mac: MAC });
    n.getLastNotificationResponse.mockImplementation(() => last as never);
    n.clearLastNotificationResponse.mockImplementation(() => {
      last = null;
    });
    const first = await launch({ paired: true });
    await waitFor(() => expect(first.view.getPathname()).toBe(`/session/${k(SESSION)}`));
    await act(async () => screen.unmount());
    const second = await launch({ paired: true });
    await screen.findByText("Sessions list");
    expect(second.view.getPathname()).toBe("/");
  });

  it("a tap during the notifications step waits, and opens after Not now", async () => {
    mockProject = "11111111-2222-3333-4444-555555555555";
    const { sockets, view } = await launch();
    await fireEvent.changeText(await screen.findByLabelText("Pairing link"), LINK);
    await fireEvent.press(screen.getByRole("button", { name: "Pair" }));
    sockets.last.open();
    const [command] = sockets.last.commandsOf("pair");
    sockets.last.receive({ type: "paired", req: command?.req, device: "iPhone", name: "mac" });
    const skip = await screen.findByRole("button", { name: "Not now" });
    await act(async () => listener()?.(tap({ session: SESSION, mac: MAC })));
    expect(view.getPathname()).toBe("/pair");
    await fireEvent.press(skip);
    await waitFor(() => expect(view.getPathname()).toBe(`/session/${k(SESSION)}`));
  });

  it("turning notifications on outlasts Android's permission dialog, which sends the app to the background and back", async () => {
    mockProject = "11111111-2222-3333-4444-555555555555";
    const { sockets } = await launch();
    await fireEvent.changeText(await screen.findByLabelText("Pairing link"), LINK);
    await fireEvent.press(screen.getByRole("button", { name: "Pair" }));
    sockets.last.open();
    const [command] = sockets.last.commandsOf("pair");
    sockets.last.receive({ type: "paired", req: command?.req, device: "iPhone", name: "mac" });
    const turnOn = await screen.findByRole("button", { name: "Turn on notifications" });
    await connected({ sockets });
    const before = sockets.last;
    // Android has no `inactive`: while its dialog is up the app is in the background, which stops
    // the link, and answering it brings the app back.
    n.requestPermissionsAsync.mockImplementationOnce(async () => {
      changeAppState("background");
      changeAppState("active");
      return { granted: true, canAskAgain: true, status: "granted" } as never;
    });
    await fireEvent.press(turnOn);
    expect(before.closed).toBe(true);
    expect(sockets.last).not.toBe(before);
    expect(sockets.last.commandsOf("register_push")).toHaveLength(0);
    // The registration waits for the link to come back, and goes on it.
    await connected({ sockets });
    await waitFor(() => expect(sockets.last.commandsOf("register_push")).toHaveLength(1));
    const [push] = sockets.last.commandsOf("register_push");
    await act(async () => sockets.last.receive({ type: "ack", req: push?.req, message: "Notifications on" }));
    expect(await screen.findByText("Sessions list")).toBeTruthy();
  });

  it("stops listening when the shell goes", async () => {
    const remove = jest.fn();
    n.addNotificationResponseReceivedListener.mockReturnValue({ remove } as never);
    await launch({ paired: true });
    await screen.findByText("Sessions list");
    await act(async () => screen.unmount());
    expect(remove).toHaveBeenCalled();
  });

  it("pairing with a project id holds on the notifications step until it is answered, then goes to Sessions", async () => {
    mockProject = "11111111-2222-3333-4444-555555555555";
    const { sockets, view } = await launch();
    await fireEvent.changeText(await screen.findByLabelText("Pairing link"), LINK);
    await fireEvent.press(screen.getByRole("button", { name: "Pair" }));
    sockets.last.open();
    const [command] = sockets.last.commandsOf("pair");
    sockets.last.receive({ type: "paired", req: command?.req, device: "iPhone", name: "mac" });
    const skip = await screen.findByRole("button", { name: "Not now" });
    expect(screen.queryByText("Sessions list")).toBeNull();
    expect(view.getPathname()).toBe("/pair");
    await fireEvent.press(skip);
    expect(await screen.findByText("Sessions list")).toBeTruthy();
    expect(view.getPathname()).toBe("/");
  });
});
