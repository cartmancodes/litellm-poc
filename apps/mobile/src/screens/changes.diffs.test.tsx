// Route: app/changes.tsx
// Each file's diff on the Changes screen, on a tap: the path it is asked by, a diff past what is
// drawn, answers that come late, and two diffs at a time.
import { measureParentSize } from "@shopify/flash-list/dist/recyclerview/utils/measureLayout";
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";

import { pairedStorage, type Rig } from "../testing/screenRig";
import { requests } from "../testing/replies";
import { flush } from "../testing/ui";
import { CLIPPED_NOTE, LOADING_DIFF, file, open, answer, answerDiff, refuse, tap, list, pull, DIFF } from "../testing/changesRig";

beforeEach(async () => {
  await pairedStorage();
  // A tall list, so FlashList draws every row (it draws only what is near the view).
  (measureParentSize as jest.Mock).mockReturnValue({ x: 0, y: 0, width: 400, height: 5000 });
});
afterEach(() => jest.restoreAllMocks());

describe("the hub's own path", () => {
  it("is what a diff is asked for by, and only the cleaned path shows", async () => {
    const rig = await open();
    const raw = "src/z\u200bw\u200fx\ry.ts";
    await answer(rig, [file(raw)]);
    const shown = "src/zwx y.ts"; // the label's newline, as a screen reader's whitespace
    expect(screen.getByText("zwx\ny.ts")).toBeTruthy();
    expect(screen.queryByText(/[\u200b\u200f\r]/)).toBeNull();
    await tap(shown);
    expect(requests(rig.sockets.last, "diff").at(-1)?.path).toBe(raw);
    await answerDiff(rig, DIFF);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
    expect(screen.queryByText(/[\u200b\u200f\r]/)).toBeNull();
  });

  it("keeps two paths that clean alike apart: two rows, two diffs", async () => {
    const rig = await open();
    const first = "a\u200b.ts";
    const second = "a\u200f.ts";
    await answer(rig, [file(first, 1, 0), file(second, 2, 0)]);
    const rows = () => screen.getAllByRole("button", { name: /^a\.ts, / });
    expect(rows()).toHaveLength(2);
    await fireEvent.press(rows()[0]!);
    await flush();
    expect(requests(rig.sockets.last, "diff").at(-1)?.path).toBe(first);
    await answerDiff(rig, "@@ -0,0 +1 @@\n+first\n");
    await fireEvent.press(rows()[1]!);
    await flush();
    expect(requests(rig.sockets.last, "diff").at(-1)?.path).toBe(second);
    await answerDiff(rig, "@@ -0,0 +1 @@\n+second\n");
    expect(screen.getByText("first")).toBeTruthy();
    expect(screen.getByText("second")).toBeTruthy();
    expect(rows().map((r) => r.props.accessibilityState.expanded)).toEqual([true, true]);
    // Closing one leaves the other open.
    await fireEvent.press(rows()[0]!);
    await flush();
    expect(screen.queryByText("first")).toBeNull();
    expect(screen.getByText("second")).toBeTruthy();
  });

  it("an edited file that two cleaned paths both name opens neither", async () => {
    const rig = await open({ file: "/Users/me/Projects/octet/a.ts" });
    await answer(rig, [file("a\u200b.ts"), file("a\u200f.ts")]);
    expect(screen.getAllByRole("button", { name: /^a\.ts, / }).map((r) => r.props.accessibilityState.expanded)).toEqual([false, false]);
    expect(requests(rig.sockets.last, "diff")).toHaveLength(0);
  });
});

describe("a diff past what is drawn", () => {
  it("ends with the note when the phone stops short of the hub's lines", async () => {
    // A parent tall enough for FlashList to draw all 2,000 lines (each measures 100).
    (measureParentSize as jest.Mock).mockReturnValue({ x: 0, y: 0, width: 400, height: 300_000 });
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, `@@ -1 +1 @@\n${"+x\n".repeat(2_050)}`, { clipped: false });
    expect(screen.getAllByTestId("diff-line")).toHaveLength(2_000);
    expect(screen.getByText(CLIPPED_NOTE)).toBeTruthy();
  });
});

describe("late answers", () => {
  it("drops a diff that answers a request from before a pull", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    const before = requests(rig.sockets.last, "diff").at(-1);
    await pull();
    await act(async () => {
      rig.sockets.last.receive({ type: "diff", req: Number(before?.req), path: "src/app.ts", text: "@@ -1 +1 @@\n+stale\n", clipped: false, binary: false });
    });
    await flush();
    expect(screen.queryByText("stale")).toBeNull();
    await answer(rig);
    expect(requests(rig.sockets.last, "diff")).toHaveLength(2);
    await answerDiff(rig, "@@ -1 +1 @@\n+fresh\n");
    expect(screen.getByText("fresh")).toBeTruthy();
    expect(screen.queryByText("stale")).toBeNull();
  });

  it("drops a diff that answers after the screen left", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await act(async () => router.back());
    await flush();
    await answerDiff(rig, DIFF);
    expect(screen.queryAllByTestId("diff-line")).toHaveLength(0);
    expect(error).not.toHaveBeenCalled();
  });
});

describe("two diffs at a time", () => {
  const FIVE = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"].map((p) => file(p));
  /** The diffs sent and not yet answered. */
  const out = (rig: Rig, answered: Set<number>) => requests(rig.sockets.last, "diff").filter((d) => !answered.has(Number(d.req)));
  /** The Mac answers the diff request `sent`. */
  async function answerOne(rig: Rig, sent: Record<string, unknown>, answered: Set<number>) {
    answered.add(Number(sent.req));
    await act(async () => {
      rig.sockets.last.receive({ type: "diff", req: Number(sent.req), path: sent.path, text: `@@ -1 +1 @@\n+${String(sent.path)}\n`, clipped: false, binary: false });
    });
    await flush();
  }
  /** Answers every diff as it is asked for, oldest first, checking that never more than two are out. */
  async function answerAll(rig: Rig, answered: Set<number>) {
    for (let next = out(rig, answered)[0]; next !== undefined; next = out(rig, answered)[0]) {
      expect(out(rig, answered).length).toBeLessThanOrEqual(2);
      await answerOne(rig, next, answered);
    }
  }
  async function openFive(rig: Rig, answered: Set<number>) {
    await answer(rig, FIVE);
    for (const f of FIVE) await tap(f.path);
    await answerAll(rig, answered);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(10); // a hunk and a line each
  }

  it("asks for at most two at once, in the order the files were opened", async () => {
    const rig = await open();
    await answer(rig, FIVE);
    for (const f of FIVE) await tap(f.path);
    expect(requests(rig.sockets.last, "diff").map((d) => d.path)).toEqual(["a.ts", "b.ts"]);
    const answered = new Set<number>();
    await answerAll(rig, answered);
    expect(requests(rig.sockets.last, "diff").map((d) => d.path)).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
  });

  it("a pull with five files open keeps at most two diffs in flight", async () => {
    const rig = await open();
    const answered = new Set<number>();
    await openFive(rig, answered);
    await pull();
    await answer(rig, FIVE);
    expect(out(rig, answered).map((d) => d.path)).toEqual(["a.ts", "b.ts"]);
    await answerAll(rig, answered);
    expect(requests(rig.sockets.last, "diff").slice(5).map((d) => d.path)).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    expect(screen.queryByText(LOADING_DIFF)).toBeNull();
    expect(screen.queryByText("Git is busy; try again")).toBeNull();
  });

  it("a pull clears the queue: the new listing's diffs go in order, none from before", async () => {
    const rig = await open();
    const answered = new Set<number>();
    await openFive(rig, answered);
    await pull();
    await answer(rig, FIVE);
    const before = out(rig, answered);
    expect(before.map((d) => d.path)).toEqual(["a.ts", "b.ts"]);
    await pull();
    await answer(rig, FIVE);
    // The two from before the pull are still out on the Mac: nothing more goes until they end.
    expect(out(rig, answered)).toHaveLength(2);
    for (const sent of before) await answerOne(rig, sent, answered);
    expect(out(rig, answered).map((d) => d.path)).toEqual(["a.ts", "b.ts"]);
    await answerAll(rig, answered);
    expect(requests(rig.sockets.last, "diff").slice(7).map((d) => d.path)).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
  });

  it("asks again for a diff the Mac was too busy for, at most three times, then shows its words", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    for (let tries = 1; tries <= 3; tries++) {
      await refuse(rig, "diff", "Git is busy; try again", "busy");
      expect(screen.queryByText("Git is busy; try again")).toBeNull();
      expect(screen.getByText(LOADING_DIFF)).toBeTruthy();
      await act(async () => void jest.advanceTimersByTime(1_000));
      expect(requests(rig.sockets.last, "diff")).toHaveLength(tries + 1);
    }
    await refuse(rig, "diff", "Git is busy; try again", "busy");
    await act(async () => void jest.advanceTimersByTime(5_000));
    expect(requests(rig.sockets.last, "diff")).toHaveLength(4);
    expect(screen.getByText("Git is busy; try again")).toBeTruthy();
  });

  it("sends nothing while offline, a busy one's retry included, and waits for a fresh listing", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await refuse(rig, "diff", "Git is busy; try again", "busy");
    const sent = () => rig.sockets.all.flatMap((x) => x.commandsOf("diff"));
    expect(sent()).toHaveLength(1);
    // The link drops before the retry is due; the retry's time passes offline.
    await act(async () => rig.sockets.last.drop());
    await act(async () => void jest.advanceTimersByTime(5_000));
    expect(sent()).toHaveLength(1);
    expect(within(list()).queryByText("Can't reach your Mac")).toBeNull(); // the banner says it, not the row
    expect(within(list()).getByText(LOADING_DIFF)).toBeTruthy();
    // Back: the listing first, then the diff.
    await act(async () => {
      rig.clock.advance(60_000);
      rig.sockets.last.open();
      rig.sockets.last.receive({ type: "welcome", device: "iPhone" });
      rig.clock.advance(50);
    });
    await flush();
    await act(async () => void jest.advanceTimersByTime(5_000));
    expect(sent()).toHaveLength(1);
    expect(requests(rig.sockets.last, "changes")).toHaveLength(1);
    await answer(rig);
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
    await answerDiff(rig, DIFF);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
  });

  it("a busy diff asked again comes in", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await refuse(rig, "diff", "Git is busy; try again", "busy");
    await act(async () => void jest.advanceTimersByTime(1_000));
    expect(requests(rig.sockets.last, "diff")).toHaveLength(2);
    await answerDiff(rig, DIFF);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
  });
});
