// The Fleet with one Mac paired, as most phones are: the Mac unpairing the phone, and the phone
// unpairing the Mac. The rig is src/testing/fleetRig.ts; several Macs are in fleet.macs.test.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { TOKEN_KEY, UNPAIR_FAILED_NOTICE } from ".";
import { loadSettings } from "../persist";
import { TOKEN } from "../testing/builders";
import { settle } from "../testing/async";
import { KEY, LINK, UNPAIRED_NOTICE, acceptOne as accept, oneMacRig as rig, paired, savedMac } from "../testing/fleetRig";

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

describe("unpaired by the Mac", () => {
  it("revoked_unpairs: a revoked or unpaired refusal deletes the key and goes to Pair with a notice", async () => {
    for (const code of ["revoked", "unpaired"] as const) {
      const r = rig();
      r.hub.setForeground(true);
      await paired(r);
      expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
      r.sockets.last.receive({ type: "refused", req: 0, reason: "This device was revoked", code });
      await new Promise((done) => setImmediate(done));
      expect(await SecureStore.getItemAsync(KEY)).toBeNull();
      expect(r.hub.snapshot()).toMatchObject({ status: "unpaired", notice: UNPAIRED_NOTICE });
      expect(r.hub.links.macs()).toEqual([]);
      expect(UNPAIRED_NOTICE).toBe("This phone was unpaired on mac");
    }
  });

  it("revoked_unpairs: a refused hello does the same", async () => {
    await savedMac();
    const r = rig();
    r.hub.setForeground(true);
    await r.hub.init();
    r.sockets.last.open();
    const [hello] = r.sockets.last.commandsOf("hello");
    r.sockets.last.receive({ type: "refused", req: hello?.req, reason: "Unknown device", code: "unpaired" });
    await new Promise((done) => setImmediate(done));
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
    expect(r.hub.snapshot()).toMatchObject({ status: "unpaired", notice: UNPAIRED_NOTICE });
  });

  it("forgets the old Mac's sessions", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    r.sockets.last.receive({
      type: "sessions",
      sessions: [
        { id: "s1", engine: "claude", workspace: "/w", mode: "ask", phase: "idle", approvals: 0, from_phone: false },
      ],
    });
    r.clock.advance(50);
    expect(r.store.getState().sessions).toHaveLength(1);
    r.sockets.last.receive({ type: "refused", req: 0, reason: "revoked", code: "revoked" });
    await new Promise((done) => setImmediate(done));
    expect(r.store.getState().sessions).toHaveLength(0);
  });

  it("a network drop never unpairs", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    r.sockets.last.drop();
    r.clock.advance(60_000);
    r.sockets.last.drop();
    await new Promise((done) => setImmediate(done));
    expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN);
    expect(r.hub.snapshot()).toMatchObject({ status: "paired", notice: null });
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalledWith(KEY);
  });

  it("clears the notice when pairing starts again", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    r.sockets.last.receive({ type: "refused", req: 0, reason: "revoked", code: "revoked" });
    await new Promise((done) => setImmediate(done));
    r.next.key = "ef".repeat(32);
    const pending = r.hub.pair(LINK, "iPhone");
    expect(r.hub.snapshot().notice).toBeNull();
    accept(r);
    await pending;
    expect(await SecureStore.getItemAsync(KEY)).toBe("ef".repeat(32));
  });
});

describe("unpair", () => {
  it("clears the key and the pairing, forgets the Mac's sessions, and shows Pair with no notice", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    const client = r.hub.links.client(r.hub.links.macs()[0] ?? "");
    r.sockets.last.receive({
      type: "sessions",
      sessions: [
        { id: "s1", engine: "claude", workspace: "/w", mode: "ask", phase: "idle", approvals: 0, from_phone: false },
      ],
    });
    r.clock.advance(50);
    expect(r.store.getState().sessions).toHaveLength(1);
    const socket = r.sockets.last;
    await r.hub.unpair();
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
    expect((await loadSettings()).pairings).toEqual([]);
    expect((await loadSettings()).deviceName).toBe("iPhone"); // kept to prefill the next pairing
    expect(r.hub.snapshot()).toEqual({ status: "unpaired", notice: null, offer: false, macs: [], notices: [] });
    expect(r.store.getState().sessions).toHaveLength(0);
    // The connection stays open just long enough for the Mac to hear "notifications off".
    expect(socket.commandsOf("register_push")).toEqual([expect.objectContaining({ token: null })]);
    socket.receive({ type: "ack", req: socket.commandsOf("register_push")[0]?.req, message: "Notifications off" });
    await settle(30);
    expect(client?.state).toBe("offline");
    expect(socket.closed).toBe(true);
  });

  it("stays quiet when the connection drops afterwards, and a restart is unpaired", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    await r.hub.unpair();
    r.clock.advance(120_000);
    expect(r.sockets.all.filter((s) => !s.closed)).toHaveLength(0);
    const again = rig();
    await again.hub.init();
    expect(again.hub.snapshot().status).toBe("unpaired");
  });

  it("tries the keychain twice; a second try that works leaves no notice", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    (SecureStore.deleteItemAsync as jest.Mock).mockRejectedValueOnce(new Error("locked"));
    await r.hub.unpair();
    expect(r.hub.snapshot()).toEqual({ status: "unpaired", notice: null, offer: false, macs: [], notices: [] });
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
  });

  it("says so when the keychain will not clear: Pair shows a notice, and the next start drops the key", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    (SecureStore.deleteItemAsync as jest.Mock)
      .mockRejectedValueOnce(new Error("locked"))
      .mockRejectedValueOnce(new Error("locked"));
    await r.hub.unpair();
    expect(UNPAIR_FAILED_NOTICE).toBe("This phone couldn't delete its pairing. Pair again to replace it.");
    expect(r.hub.snapshot()).toEqual({ status: "unpaired", notice: UNPAIR_FAILED_NOTICE, offer: false, macs: [], notices: [] });
    expect(await SecureStore.getItemAsync(KEY)).toBe(TOKEN); // still there...
    const again = rig();
    await again.hub.init(); // ...but the next launch deletes it
    expect(again.hub.snapshot().status).toBe("unpaired");
    expect(await SecureStore.getItemAsync(KEY)).toBeNull();
  });

  it("says so when the pairing cannot be cleared from settings either", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    await r.hub.unpair();
    expect(r.hub.snapshot()).toEqual({ status: "unpaired", notice: UNPAIR_FAILED_NOTICE, offer: false, macs: [], notices: [] });
  });

  it("a foreground event while unpairing does not start the old client again", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    const sockets = r.sockets.all.length;
    const old = r.sockets.last;
    const pending = r.hub.unpair();
    r.hub.setForeground(false);
    r.hub.setForeground(true);
    await pending;
    r.clock.advance(120_000);
    expect(r.sockets.all).toHaveLength(sockets);
    expect(old.closed).toBe(true);
  });

  it("shows Pair at once, and refuses a pairing until the storage writes are done", async () => {
    const r = rig();
    r.hub.setForeground(true);
    await paired(r);
    const pending = r.hub.unpair();
    expect(r.hub.snapshot()).toEqual({ status: "unpaired", notice: null, offer: false, macs: [], notices: [] });
    expect(await r.hub.pair(LINK, "iPhone")).toMatchObject({ ok: false, clear: false });
    await pending;
    r.clock.advance(2_000); // the Mac never answered the goodbye
    expect(r.sockets.all.filter((s) => !s.closed)).toHaveLength(0);
  });

  it("does nothing when not paired, and a second call while one runs is ignored", async () => {
    const r = rig();
    await r.hub.init();
    await r.hub.unpair();
    expect(r.hub.snapshot()).toMatchObject({ status: "unpaired", notice: null });
    const p = rig();
    p.hub.setForeground(true);
    await paired(p);
    await Promise.all([p.hub.unpair(), p.hub.unpair()]);
    expect(p.hub.snapshot().status).toBe("unpaired");
  });
});
