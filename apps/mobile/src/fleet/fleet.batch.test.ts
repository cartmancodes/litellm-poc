// The Fleet's one batch window between a frame and the store: each Mac's client hands its frames
// on as they come (`batchMs: 0`), and the shared coalescer alone holds them, to one store commit
// per 50 ms. With two Macs streaming, the client's own window and the coalescer's drifted apart
// and stacked: an approval took up to 100 ms to reach the store. An approval does not wait for
// the window at all: it is the frame someone is waiting on.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

import { COALESCE_MS } from "../coalesce";
import { keyOf } from "../macs";
import { watch } from "../store";
import { settle } from "../testing/async";
import type { FakeSocket } from "../testing/fakes";
import { macsRig, pairWith } from "../testing/fleetRig";
import { TOKEN_KEY, tokenKeyOf } from ".";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { eas: { projectId: "11111111-2222-3333-4444-555555555555" } } } },
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  for (const id of ["m00000001", "m00000002"]) await SecureStore.deleteItemAsync(tokenKeyOf(id));
});

const ROW = { id: "a", engine: "claude", workspace: "/w", mode: "ask", phase: "running", approvals: 0, from_phone: false };

describe("one batch window between a frame and the store", () => {
  it("with two Macs streaming, an approval reaches the store at once, and records in at most one commit per 50 ms", async () => {
    const r = macsRig();
    r.fleet.setForeground(true);
    await r.fleet.init();
    const macs: { id: string; socket: FakeSocket; seq: number }[] = [];
    for (const [id, host, key] of [
      ["m00000001", "studio", "aa".repeat(32)],
      ["m00000002", "laptop", "bb".repeat(32)],
    ] as const) {
      const socket = await pairWith(r, host, key);
      socket.receive({ type: "sessions", sessions: [ROW] });
      r.clock.advance(100);
      watch(r.store, r.fleet.links, keyOf(id, "a"));
      socket.receive({ type: "subscribed", session: "a", from: "start", journals: ["j"] });
      socket.receive({ type: "ack", req: socket.commandsOf("subscribe")[0]?.req, message: "ok" }); // the replay is over
      macs.push({ id, socket, seq: 0 });
    }
    r.clock.advance(200);
    await settle(30);

    const send = (mac: (typeof macs)[number], event: object) =>
      mac.socket.receive({ type: "event", session: "a", journal: "j", seq: ++mac.seq, event });
    const approvalsOf = (mac: (typeof macs)[number]) => r.store.getState().bySession.get(keyOf(mac.id, "a"))?.approvals ?? [];
    const waits: number[] = [];
    let waiting: { mac: (typeof macs)[number]; id: number; at: number } | null = null;
    const commits: { at: number; approval: boolean }[] = [];
    const off = r.store.subscribe(() =>
      commits.push({ at: r.clock.now(), approval: waiting !== null && approvalsOf(waiting.mac).some((a) => a.id === waiting?.id) }),
    );

    // Text from both Macs every 10 ms (the second 3 ms behind), and an approval every 113 ms,
    // from each Mac in turn: 113 is 13 past a multiple of 50, so over 100 approvals each Mac's
    // lands at every point of both windows, each answered before the next.
    for (let t = 0, id = 1; waits.length < 100; t++) {
      if (t > 20_000) throw new Error(`only ${waits.length} approvals arrived`);
      macs.forEach((mac, i) => {
        if ((t + i * 17) % 10 === 0) send(mac, { type: "text", data: "chunk " });
      });
      if (t % 113 === 0) {
        if (waiting !== null) throw new Error(`approval ${waiting.id} still not in the store`);
        const mac = macs[id % macs.length];
        if (!mac) throw new Error("no Mac");
        waiting = { mac, id: id++, at: r.clock.now() };
        send(mac, { type: "approval", data: { id: waiting.id, summary: { action: "Bash", command: "ls", files: [], scope: "once" }, detail: "" } });
      }
      r.clock.advance(1);
      if (waiting && approvalsOf(waiting.mac).some((a) => a.id === waiting?.id)) {
        waits.push(r.clock.now() - waiting.at);
        send(waiting.mac, { type: "approval_closed", data: waiting.id }); // answered: the next has room
        waiting = null;
      }
    }
    off();

    // In the store the tick it came in, wherever it fell in the window.
    expect(Math.max(...waits)).toBeLessThanOrEqual(1);
    // The coalescer still caps the store at one commit of records per 50 ms, whatever the clients
    // hand it: only the commit that brings an approval comes sooner.
    const gaps = commits.slice(1).filter((c) => !c.approval).map((c) => c.at - (commits[commits.indexOf(c) - 1]?.at ?? 0));
    expect(gaps.length).toBeGreaterThan(100);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(COALESCE_MS);
    expect(commits.filter((c) => c.approval)).toHaveLength(100);
  });
});
