// The endings of a pairing that the Pair screen's tests (src/screens/pair.pairing.test.tsx) cannot
// reach through the screen: a cancel once the phone is saving, a scan while a pairing is out, and a
// link the system opens while the screen is up.
import { act, renderHook } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { fromHex } from "./client/link";
import { newKeyPair } from "./client/noise";
import { Fleet, tokenKeyOf, type Keychain } from "./fleet";
import { usePairing } from "./pairing";
import { createOctetStore } from "./store";
import { settle } from "./testing/async";
import { TOKEN } from "./testing/builders";
import { FakeClock, Sockets, pairLinkTo } from "./testing/fakes";
import { M, newM } from "./testing/keys";
import { hideToast, toastStore } from "./toast";

const mockRouter = { replace: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));

const SECRET = "ab".repeat(32);
const LINK = pairLinkTo("mac", SECRET, { relay: "relay.example.test" });
const OTHER = pairLinkTo("mini", SECRET, { relay: "relay.example.test" });

/** A Fleet on fake sockets, its keys kept in `keychain`. */
async function fleetOn(keychain?: Keychain) {
  const sockets = new Sockets();
  const clock = new FakeClock();
  const fleet = new Fleet({
    factory: () => sockets.factory,
    newKey: () => newKeyPair(() => fromHex(TOKEN) ?? new Uint8Array(32)),
    store: createOctetStore(),
    clientOptions: { now: clock.now, schedule: clock.schedule },
    newId: newM,
    ...(keychain ? { keychain } : {}),
  });
  await fleet.init();
  return { fleet, sockets };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  hideToast();
});

describe("usePairing", () => {
  it("a cancel once the phone is saving keeps the pairing, but shows nothing: no toast, no Inbox, no words", async () => {
    // A keychain that holds the key's save until the test lets it go.
    const kept = new Map<string, string>();
    let saving!: () => void;
    const started = new Promise<void>((resolve) => (saving = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { fleet, sockets } = await fleetOn({
      get: async (key) => kept.get(key) ?? null,
      set: async (key, value) => {
        saving();
        await gate;
        kept.set(key, value);
      },
      delete: async (key) => {
        kept.delete(key);
      },
    });
    const { result } = await renderHook(() => usePairing(fleet));
    await act(async () => result.current.setLink(LINK));
    await act(async () => result.current.pair());
    const socket = sockets.last;
    await act(async () => {
      socket.open();
      const [command] = socket.commandsOf("pair");
      socket.receive({ type: "pair_code", req: command?.req, code: "482913" });
      socket.receive({ type: "paired", req: command?.req, device: "iPhone", name: "mac" });
      socket.drop(1000);
    });
    await act(async () => started);
    await act(async () => result.current.cancel());
    await act(async () => {
      release();
      await settle(30);
    });
    // The Mac has the device, so the phone keeps it (src/fleet/fleet.relay.test.ts) ...
    expect(kept.get(tokenKeyOf(M))).toBe(TOKEN);
    expect(fleet.snapshot().macs.map((m) => m.macName)).toEqual(["mac"]);
    // ... but nothing shows for a pairing the user cancelled.
    expect(toastStore.getState().toast).toBeNull();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
    expect(result.current.link).toBe(LINK);
  });

  it("a scan while a pairing is out changes nothing", async () => {
    const { fleet, sockets } = await fleetOn();
    const { result, unmount } = await renderHook(() => usePairing(fleet));
    await act(async () => result.current.setLink(LINK));
    await act(async () => result.current.pair());
    expect(result.current.busy).toBe(true);
    await act(async () => result.current.onScan(OTHER));
    await act(async () => result.current.onScan("WIFI:S:cafe;;"));
    expect(result.current.link).toBe(LINK);
    expect(result.current.error).toBeNull();
    expect(sockets.all).toHaveLength(1);
    await act(async () => unmount());
  });

  it("a link the system opens while the screen is up takes the place of what was there, unless a pairing is out", async () => {
    const { fleet } = await fleetOn();
    const { result, rerender, unmount } = await renderHook((opened?: string) => usePairing(fleet, opened), { initialProps: undefined });
    expect(result.current.entering).toBe(false);
    // A bad scan, then the system opens a link: the scan's words go, and the link fills in.
    await act(async () => result.current.onScan("WIFI:S:cafe;;"));
    expect(result.current.error).toBe("That isn't an Octet pairing link");
    await rerender(LINK);
    expect(result.current.link).toBe(LINK);
    expect(result.current.entering).toBe(true);
    expect(result.current.error).toBeNull();
    // The scan is forgotten: the camera seeing that code again is a fresh look.
    await act(async () => result.current.onScan("WIFI:S:cafe;;"));
    expect(result.current.error).toBe("That isn't an Octet pairing link");
    // While a pairing is out, another opened link does not take its place.
    await act(async () => result.current.pair());
    await rerender(OTHER);
    expect(result.current.link).toBe(LINK);
    expect(result.current.busy).toBe(true);
    await act(async () => unmount());
  });
});
