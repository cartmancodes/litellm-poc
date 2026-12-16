// The Fleet with one Mac paired, as most phones are: starting from what was saved, and the app
// going to the background and back. The rig is src/testing/fleetRig.ts; several Macs are in
// fleet.macs.test.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { TOKEN_KEY } from ".";
import { forgetSettings, loadSettings, saveSettings } from "../persist";
import { TOKEN } from "../testing/builders";
import { KEY, LINK, PAIRING, RELAY, URL_, acceptOne as accept, oneMacRig as rig, paired, savedMac } from "../testing/fleetRig";

let mockProject: string | undefined = "11111111-2222-3333-4444-555555555555";
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { extra: { eas: { projectId: mockProject } } };
    },
  },
}));

beforeEach(async () => {
  mockProject = "11111111-2222-3333-4444-555555555555";
  await AsyncStorage.clear();
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(KEY);
  jest.clearAllMocks();
});

describe("starting", () => {
  it("is unpaired without a saved token", async () => {
    const r = rig();
    expect(r.hub.snapshot().status).toBe("loading");
    await r.hub.init();
    expect(r.hub.snapshot()).toMatchObject({ status: "unpaired", notice: null });
    expect(r.hub.links.macs()).toEqual([]);
  });

  it("does not trust a saved relay address that is not one a link gives: unpaired, key dropped", async () => {
    for (const relay of ["wss://evil.example/path", "https://relay.example.test/", "wss://relay.example.test:99999/", "wss://relay.example.test", "javascript:x"]) {
      await SecureStore.setItemAsync(KEY, TOKEN);
      await saveSettings({ pairings: [{ ...PAIRING, relay }] });
      const r = rig();
      r.hub.setForeground(true);
      await r.hub.init();
      expect([relay, r.hub.snapshot().status]).toEqual([relay, "unpaired"]);
      expect(await SecureStore.getItemAsync(KEY)).toBeNull();
      expect(r.sockets.all).toHaveLength(0);
    }
  });

  it("connects with the saved key through the saved relay, when the app is in the foreground", async () => {
    await savedMac();
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    expect(r.hub.snapshot().status).toBe("paired");
    expect(r.sockets.last.url).toBe(URL_);
    r.sockets.last.open();
    expect(r.sockets.last.commandsOf("hello")).toEqual([{ v: 1, type: "hello", req: expect.any(Number) }]);
  });

  it("does not connect while the app is in the background", async () => {
    await savedMac();
    const r = rig();
    r.hub.setForeground(false);
    await r.hub.init();
    expect(r.hub.snapshot().status).toBe("paired");
    expect(r.sockets.all).toHaveLength(0);
    r.hub.setForeground(true);
    expect(r.sockets.all).toHaveLength(1);
  });

  it("keeps a good key when the settings cannot be read once at launch", async () => {
    await savedMac();
    forgetSettings(); // a launch: nothing is held yet, so this read goes to storage
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error("busy"));
    const first = rig();
    await first.hub.init();
    expect(first.hub.snapshot().status).toBe("unpaired");
    expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
    // The next launch reads them and is paired again, with no new pairing.
    const second = rig();
    await second.hub.init();
    expect(second.hub.snapshot().status).toBe("paired");
  });

  it("takes garbled settings for the defaults: no pairing, so Pair shows and nothing connects", async () => {
    await SecureStore.setItemAsync(KEY, TOKEN);
    await AsyncStorage.setItem("octet.settings.v1", "{not json");
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    expect(r.hub.snapshot().status).toBe("unpaired");
    expect(r.sockets.all).toHaveLength(0);
  });

  it("pairs over garbled settings: the save replaces them, and the pairing is kept", async () => {
    for (const junk of ["not json", "[]", "null"]) {
      await AsyncStorage.setItem("octet.settings.v1", junk);
      forgetSettings(); // the last pass left its settings held: this pass must read the junk
      jest.mocked(AsyncStorage.getItem).mockClear();
      await SecureStore.deleteItemAsync(KEY);
      const r = rig();
      await r.hub.init();
      expect([junk, jest.mocked(AsyncStorage.getItem).mock.calls.length]).toEqual([junk, 1]);
      const pending = r.hub.pair(LINK, "iPhone");
      accept(r);
      expect([junk, await pending]).toEqual([junk, { ok: true, macName: expect.any(String) }]);
      expect((await loadSettings()).pairings.map((p) => p.relay)).toEqual([`wss://${RELAY}/`]);
      expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
      r.hub.setForeground(false);
    }
  });

  it("is unpaired when the keychain cannot be read, and keeps the pairing for the next launch", async () => {
    await savedMac();
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error("locked"));
    const r = rig();
    await r.hub.init();
    expect(r.hub.snapshot().status).toBe("unpaired");
    expect((await loadSettings()).pairings).toEqual([PAIRING]);
    expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
  });
});

describe("the app's lifecycle", () => {
  it("stops the client in the background, leaving no timer, and starts it on return", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    const socket = r.sockets.last;
    r.hub.setForeground(false);
    expect(socket.closed).toBe(true);
    expect(r.clock.pending).toBe(0);
    r.hub.setForeground(true);
    expect(r.sockets.last).not.toBe(socket);
    r.sockets.last.open();
    expect(r.sockets.last.commandsOf("hello")).toHaveLength(1);
  });

  it("foreground_reconnects_now: returning while a reconnect waits skips the backoff", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    const dropped = r.sockets.last;
    dropped.drop();
    expect(r.clock.delays).toEqual([500]); // the client waits out its backoff
    expect(r.sockets.all).toHaveLength(2);
    r.hub.setForeground(true); // the app is active again
    expect(r.sockets.all).toHaveLength(3);
    expect(r.clock.delays).not.toContain(500); // the backoff timer was cancelled, not left to connect again
    r.clock.advance(500);
    expect(r.sockets.all).toHaveLength(3);
    expect(r.sockets.last).not.toBe(dropped);
    r.sockets.last.open();
    expect(r.sockets.last.commandsOf("hello")).toHaveLength(1);
    // A link that is up is left alone.
    r.sockets.last.receive({ type: "welcome", device: "iPhone" });
    r.hub.setForeground(true);
    expect(r.sockets.all).toHaveLength(3);
  });

  it("sends no ping in the background", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    const socket = r.sockets.last;
    r.hub.setForeground(false);
    r.clock.advance(120_000);
    expect(socket.commandsOf("ping")).toHaveLength(0);
    expect(r.clock.pending).toBe(0);
  });

  it("does nothing without a client", () => {
    const r = rig();
    r.hub.setForeground(false);
    r.hub.setForeground(true);
    expect(r.sockets.all).toHaveLength(0);
  });

  it("gives up an unfinished pairing in the background", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    r.hub.setForeground(false);
    expect((await pending).ok).toBe(false);
  });
});
