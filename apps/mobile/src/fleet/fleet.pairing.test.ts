// The Fleet with one Mac paired, as most phones are: pairing it, and what a pairing keeps in the
// keychain and the settings. The rig is src/testing/fleetRig.ts; several Macs are in
// fleet.relay.test.ts and fleet.macs.test.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { Fleet, TOKEN_KEY } from ".";
import { loadSettings } from "../persist";
import { createOctetStore } from "../store";
import { M } from "../testing/keys";
import { TOKEN } from "../testing/builders";
import { KEY, LINK, PAIRING, SECRET, URL_, acceptOne as accept, oneMacRig as rig } from "../testing/fleetRig";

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

describe("pairing", () => {
  it("sends the secret, name and platform, then keeps the private key in the keychain and the relay, channel and hub key in settings", async () => {
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(` ${LINK}\n`, "Shubho's iPhone");
    expect(r.sockets.last.url).toBe(URL_);
    accept(r);
    expect(await pending).toEqual({ ok: true, macName: expect.any(String) });
    expect(r.sockets.last.closed).toBe(true); // the pairing socket is done
    expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
    const settings = await loadSettings();
    expect(settings.pairings).toEqual([{ ...PAIRING, deviceName: "Shubho's iPhone" }]);
    expect(settings.deviceName).toBe("Shubho's iPhone");
    // The private key is nowhere else on disk.
    expect(JSON.stringify(await AsyncStorage.getAllKeys())).not.toContain(TOKEN);
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toContain(TOKEN);
    expect(r.hub.snapshot().status).toBe("paired");
  });

  it("sent the pair command with the secret, name and platform", async () => {
    const r = rig();
    await r.hub.init();
    void r.hub.pair(LINK, "Pixel");
    r.sockets.last.open();
    expect(r.sockets.last.commandsOf("pair")).toEqual([
      expect.objectContaining({ secret: SECRET, name: "Pixel", platform: "ios" }),
    ]);
  });

  it("says hello on a connection of its own once paired: the hub closes the one it paired on", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    const pairing = r.sockets.last;
    accept(r);
    await pending;
    const socket = r.sockets.last;
    expect(socket).not.toBe(pairing);
    expect(socket.url).toBe(URL_);
    socket.open();
    expect(socket.commandsOf("hello")).toEqual([{ v: 1, type: "hello", req: expect.any(Number) }]);
    socket.receive({ type: "welcome", device: "iPhone", name: "mac" });
    expect(r.store.getState().hubs.get(M)).toBe("ready");
  });

  it("refuses a link that is not a pairing link without opening a socket", async () => {
    const r = rig();
    await r.hub.init();
    const result = await r.hub.pair("https://example.com/", "iPhone");
    expect(result).toEqual({ ok: false, message: "That isn't an Octet pairing link", clear: false });
    expect(r.sockets.all).toHaveLength(0);
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
  });

  it("refuses a link of the Tailscale days, without opening a socket", async () => {
    const r = rig();
    await r.hub.init();
    const result = await r.hub.pair(`https://mac.tail1234.ts.net/#pair=${SECRET}`, "iPhone");
    expect(result).toEqual({ ok: false, message: "That isn't an Octet pairing link", clear: false });
    expect(r.sockets.all).toHaveLength(0);
  });

  it("shows the hub's code while the Mac asks, and only once the hub has sent it", async () => {
    const r = rig();
    await r.hub.init();
    const codes: string[] = [];
    const pending = r.hub.pair(LINK, "iPhone", (code) => codes.push(code));
    const socket = r.sockets.last;
    socket.open();
    expect(codes).toEqual([]);
    const [command] = socket.commandsOf("pair");
    socket.receive({ type: "pair_code", req: command?.req, code: "482913" });
    expect(codes).toEqual(["482913"]);
    socket.receive({ type: "paired", req: command?.req, device: "iPhone", name: "mac" });
    expect(await pending).toEqual({ ok: true, macName: expect.any(String) });
  });

  it("shows the hub's words when it refuses", async () => {
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    const socket = r.sockets.last;
    socket.open();
    const [command] = socket.commandsOf("pair");
    socket.receive({ type: "refused", req: command?.req, reason: "A device with that name is already paired", code: "invalid" });
    // The Mac kept its code: only a spent or expired one (`unpaired`) is no good any more.
    expect(await pending).toEqual({ ok: false, message: "A device with that name is already paired", clear: false });
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
    expect(r.hub.snapshot().status).toBe("unpaired");
  });

  it("forgets the link only when the Mac says its code is spent or expired", async () => {
    for (const [code, clear] of [["unpaired", true], ["invalid", false], ["rate_limited", false], ["busy", false]] as const) {
      const r = rig();
      await r.hub.init();
      const pending = r.hub.pair(LINK, "iPhone");
      const socket = r.sockets.last;
      socket.open();
      const [command] = socket.commandsOf("pair");
      socket.receive({ type: "refused", req: command?.req, reason: "No", code });
      expect([code, await pending]).toEqual([code, { ok: false, message: "No", clear }]);
    }
  });

  it("says so when the Mac cannot be reached", async () => {
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    r.sockets.last.drop();
    expect(await pending).toEqual({ ok: false, message: "Can't reach your Mac", clear: false });
  });

  it("falls back to the platform's name for a blank device name", async () => {
    const r = rig();
    await r.hub.init();
    void r.hub.pair(LINK, "   ");
    r.sockets.last.open();
    expect(r.sockets.last.commandsOf("pair")).toEqual([expect.objectContaining({ name: "iPhone" })]);
  });

  it("the_private_key_is_this_device_only: it never rides a backup to another handset", async () => {
    const only = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    await pending;
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(KEY, TOKEN, only);
    // Read and delete name the same options, so they reach the same keychain item.
    await rig().hub.init(); // the next launch reads it
    expect(SecureStore.getItemAsync).toHaveBeenCalledWith(KEY, only);
    r.sockets.last.open();
    r.sockets.last.receive({ type: "refused", req: 0, reason: "revoked", code: "revoked" });
    await new Promise((done) => setImmediate(done));
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(KEY, only);
  });

  it("clears and retries the keychain write once", async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("locked"));
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    expect(await pending).toEqual({ ok: true, macName: expect.any(String) });
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(KEY, expect.anything());
    expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
    expect(r.hub.snapshot().status).toBe("paired");
  });

  it("tells the user how to recover when the keychain refuses the key twice", async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error("locked")).mockRejectedValueOnce(new Error("locked"));
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "Work phone");
    accept(r);
    expect(await pending).toEqual({
      ok: false,
      message:
        "This phone paired but couldn't save it. On the Mac run `octet hub revoke Work phone`, then pair again with a new code.",
      clear: true,
    });
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
    expect(r.hub.snapshot().status).toBe("unpaired");
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
  });

  it("treats a pairing that cannot be saved like a keychain failure", async () => {
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error("full"));
    const r = rig();
    await r.hub.init();
    const pending = r.hub.pair(LINK, "iPhone");
    accept(r);
    const result = await pending;
    expect(result).toEqual({
      ok: false,
      message:
        "This phone paired but couldn't save it. On the Mac run `octet hub revoke iPhone`, then pair again with a new code.",
      clear: true,
    });
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
    expect(r.hub.snapshot().status).toBe("unpaired");
  });

  it("pairs one link at a time", async () => {
    const r = rig();
    await r.hub.init();
    const first = r.hub.pair(LINK, "iPhone");
    expect(await r.hub.pair(LINK, "iPhone")).toEqual({ ok: false, message: "Already pairing", clear: false });
    expect(r.sockets.all).toHaveLength(1);
    accept(r);
    await first;
  });

  it("names the default device by platform", () => {
    const r = rig();
    expect(r.hub.defaultName()).toBe("iPhone");
    const android = new Fleet({
      factory: () => r.sockets.factory,
      store: createOctetStore(),
      platform: "android",
    });
    expect(android.defaultName()).toBe("Android phone");
  });
});
