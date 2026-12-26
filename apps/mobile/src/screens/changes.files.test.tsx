// Route: app/changes.tsx
// The Changes screen (`/changes?id=<session>&file=<path>`): what the session's workspace changed
// against HEAD, the list and how it is refreshed, refusals and offline, the Checks and Branch cards;
// and the ways there (a file-edit tool entry's "view ›", Usage's and Session info's "Changes ›").
// Each file's diff is in changes.diffs.test.tsx.
import { measureParentSize } from "@shopify/flash-list/dist/recyclerview/utils/measureLayout";
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import Changes from "../../app/changes";
import Session from "../../app/session/[id]";
import Usage from "../../app/usage";
import * as changesWords from "../changes";
import { MENU_DISMISS_MS } from "../components/ModelModeMenu";
import { launch, pairedStorage, type Rig } from "../testing/screenRig";
import { k } from "../testing/keys";
import { lastReq, requests } from "../testing/replies";
import { flush } from "../testing/ui";
import { ASK_AGAIN, BINARY_NOTE, CLIPPED_NOTE, LOADING_DIFF, NO_TESTS, SESSION, A, tones, look, file, FILES, open, answer, answerDiff, refuse, row, tap, list, pull, tool, feed, DIFF } from "../testing/changesRig";

beforeEach(async () => {
  await pairedStorage();
  // A tall list, so FlashList draws every row (it draws only what is near the view).
  (measureParentSize as jest.Mock).mockReturnValue({ x: 0, y: 0, width: 400, height: 5000 });
});
afterEach(() => jest.restoreAllMocks());

describe("the header", () => {
  it("is ‹, Changes, and the name, the file count and the lines under it", async () => {
    const rig = await open();
    expect(screen.getByText("Changes")).toBeTruthy();
    expect(screen.getByText("octet")).toBeTruthy(); // before the Mac answers
    await answer(rig);
    expect(screen.getByText("octet · 2 files · +23 −1")).toBeTruthy();
    const back = screen.getByRole("button", { name: "Back" });
    const style = StyleSheet.flatten(back.props.style) as { minHeight?: number; minWidth?: number };
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(style.minWidth).toBeGreaterThanOrEqual(44);
  });

  it("says no changes for none", async () => {
    const rig = await open();
    await answer(rig, []);
    expect(screen.getByText("octet · no changes")).toBeTruthy();
    expect(screen.getByText("Nothing changed since the last commit")).toBeTruthy();
  });

  it("‹ goes back", async () => {
    const rig = await open();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    await flush();
    expect(rig.view.getPathname()).toBe("/");
  });
});

describe("the files", () => {
  it("asks the Mac for the session's changes once the connection is ready", async () => {
    const rig = await open();
    expect(requests(rig.sockets.last, "changes")).toEqual([{ v: 1, type: "changes", req: expect.any(Number), session: SESSION }]);
    expect(screen.getByText("Loading changes…")).toBeTruthy();
  });

  it("lists each file: its status, name, directory, lines and bar", async () => {
    const rig = await open();
    await answer(rig, [file("src/app.ts", 3, 1), file("README.md", 20, 0, { status: "A" }), file("crates/x/y.rs", 0, 0, { status: "D" })]);
    const app = within(row("src/app.ts"));
    expect(app.getByText("M")).toBeTruthy();
    expect(tones("muted")).toContain(look(app.getByText("M")).color);
    expect(app.getByText("app.ts")).toBeTruthy();
    expect(app.getByText("src")).toBeTruthy();
    expect(tones("muted")).toContain(look(app.getByText("src")).color);
    expect(app.getByText("+3 −1")).toBeTruthy();
    expect(app.getByTestId("bar-on").props.children).toBe("■");
    expect(app.getByTestId("bar-off").props.children).toBe("■■■■");
    expect(tones("accent")).toContain(look(app.getByTestId("bar-on")).color);
    expect(tones("edge")).toContain(look(app.getByTestId("bar-off")).color);

    const readme = within(row("README.md"));
    expect(readme.getByText("A")).toBeTruthy();
    expect(readme.getByTestId("bar-on").props.children).toBe("■■■");
    expect(within(row("crates/x/y.rs")).getByText("D")).toBeTruthy();
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ expanded: false });
    const style = StyleSheet.flatten(row("src/app.ts").props.style) as { minHeight?: number };
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
  });

  it("wraps a row at a large text size: its lines and bar go under the name, never squeeze it to a sliver", async () => {
    const rig = await open();
    await answer(rig, [file("src/app.ts", 3, 1)]);
    const app = within(row("src/app.ts"));
    expect(look(row("src/app.ts"))).toMatchObject({ flexDirection: "row", flexWrap: "wrap", alignContent: "center" });
    // The status letter is at least its 9 pt, as wide as a larger letter needs.
    expect(look(app.getByText("M"))).toMatchObject({ minWidth: 9 });
    expect(look(app.getByText("M")).width).toBeUndefined();
    // The name and directory take the room the rest leave, and never less than 160 pt (so a name at a large text size wraps by words, not letters).
    expect(look(app.getByText("app.ts").parent as never)).toMatchObject({ flexBasis: 0, flexGrow: 1, minWidth: 160 });
  });

  it("counts the files the Mac did not list", async () => {
    const rig = await open();
    await answer(rig, FILES, { more: 3 });
    expect(screen.getByText("3 more files on the Mac")).toBeTruthy();
    expect(screen.getByText("octet · 5 files · +23 −1")).toBeTruthy();
  });

  it("a tap asks for the file's diff and draws its lines", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toEqual([{ v: 1, type: "diff", req: expect.any(Number), session: SESSION, path: "src/app.ts" }]);
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByText("Loading the diff…")).toBeTruthy();
    await answerDiff(rig, DIFF);
    expect(screen.queryByText("Loading the diff…")).toBeNull();
    // The header lines are git's, not the change's.
    expect(screen.queryByText("+++ b/src/app.ts")).toBeNull();
    expect(screen.queryByText(/^index /)).toBeNull();

    const lines = screen.getAllByTestId("diff-line");
    expect(lines).toHaveLength(4);
    const [hunk, plain, del, add] = lines.map((l) => within(l));
    expect(tones("muted")).toContain(look(hunk!.getByText("@@ -1,3 +1,3 @@")).color);
    expect(tones("fg")).toContain(look(plain!.getByText("const a = 1;")).color);
    expect(look(lines[1]!).backgroundColor).toBeUndefined();

    const deleted = del!.getByText("const b = 2;");
    expect(tones("muted")).toContain(look(deleted).color);
    expect(look(deleted).textDecorationLine).toBe("line-through");
    expect(tones("muted")).toContain(look(del!.getByText("−")).color);

    expect(tones("selected")).toContain(look(lines[3]!).backgroundColor);
    expect(tones("accent")).toContain(look(add!.getByText("+")).color);
    expect(tones("fg")).toContain(look(add!.getByText("const b = 3;")).color);
  });

  it("keeps a diff for the screen: closing and opening again asks nothing", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF);
    await tap("src/app.ts");
    expect(screen.queryAllByTestId("diff-line")).toHaveLength(0);
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ expanded: false });
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toHaveLength(1);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
  });

  it("asks once while a diff is on its way", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await tap("src/app.ts");
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toHaveLength(1);
    await answerDiff(rig, DIFF);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
  });

  it("says when the rest of a diff is on the Mac, and when a file is binary", async () => {
    const rig = await open();
    await answer(rig, [file("src/app.ts"), file("logo.png", 0, 0, { binary: true, status: "A" })]);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF, { clipped: true });
    expect(screen.getByText(CLIPPED_NOTE)).toBeTruthy();
    await tap("logo.png");
    expect(requests(rig.sockets.last, "diff").at(-1)).toMatchObject({ path: "logo.png" });
    await answerDiff(rig, "diff --git a/logo.png b/logo.png\nBinary files /dev/null and b/logo.png differ\n", { binary: true });
    expect(screen.getByText(BINARY_NOTE)).toBeTruthy();
    expect(screen.queryByText(/^Binary files/)).toBeNull();
  });

  it("shows a refused diff in the hub's words, and asks again on the next opening", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await refuse(rig, "diff", "fatal: bad object HEAD", "unavailable");
    const words = screen.getByText("fatal: bad object HEAD");
    expect(tones("fg")).toContain(look(words).color);
    await tap("src/app.ts");
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toHaveLength(2);
    await answerDiff(rig, DIFF);
    expect(screen.queryByText("fatal: bad object HEAD")).toBeNull();
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
  });

  it("draws a hostile path as plain text", async () => {
    const rig = await open();
    const hostile = "docs/\u001b]8;;https://evil.test\u0007<img src=x onerror=alert(1)>[click](javascript:alert(1))\u001b]8;;\u0007\u202e.md";
    await answer(rig, [file(hostile)]);
    const name = "<img src=x onerror=alert(1)>[click](javascript:alert(1)).md";
    const text = screen.getByText(name);
    expect(text.type).toBe("Text");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByText(/evil\.test/)).toBeNull();
    expect(screen.queryByText(/\u001b/)).toBeNull();
    // The diff is asked for by the hub's own path, never drawn.
    await tap(`docs/${name}`);
    expect(requests(rig.sockets.last, "diff").at(-1)?.path).toBe(hostile);
    await answerDiff(rig, "@@ -0,0 +1 @@\n+<script>alert(1)</script>\u001b]8;;https://evil.test\u0007x\u001b]8;;\u0007\n");
    expect(screen.getByText("<script>alert(1)</script>x").type).toBe("Text");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

describe("a reload that is not a pull", () => {
  /** The link drops and comes back: the screen lists again on the new one. */
  async function reconnect(rig: Rig) {
    await act(async () => rig.sockets.last.drop());
    await act(async () => {
      rig.clock.advance(60_000);
      rig.sockets.last.open();
      rig.sockets.last.receive({ type: "welcome", device: "iPhone" });
      rig.clock.advance(50);
    });
    await flush();
  }

  it("asks again for an open diff whose file looks as it was, showing the kept one meanwhile", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF);
    await reconnect(rig);
    await answer(rig);
    // The same counts can hide a new edit: the open file's diff is asked for again.
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
    expect(screen.getAllByTestId("diff-line")).toHaveLength(4);
    expect(screen.queryByText(LOADING_DIFF)).toBeNull();
    await answerDiff(rig, DIFF.replace("const b = 3;", "const b = 4;"));
    expect(screen.getByText("const b = 4;")).toBeTruthy();
    expect(screen.queryByText("const b = 3;")).toBeNull();
  });

  it("forgets a closed file's diff, so opening it again asks for a fresh one", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF);
    await tap("src/app.ts");
    await reconnect(rig);
    await answer(rig);
    expect(requests(rig.sockets.last, "diff")).toHaveLength(0);
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
    expect(screen.getByText(LOADING_DIFF)).toBeTruthy();
  });

  it.each([
    ["its lines added", { add: 9 }],
    ["its lines deleted", { del: 9 }],
    ["its status", { status: "R" as const }],
  ])("asks again for a diff whose file changed %s", async (_what, change) => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF);
    await reconnect(rig);
    await answer(rig, [file("src/app.ts", 3, 1, change), FILES[1]!]);
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
    expect(screen.getByText(LOADING_DIFF)).toBeTruthy();
  });
});

describe("pull to refresh", () => {
  it("asks again, forgets the diffs, and asks again for the open file's", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF);
    expect(list().props.refreshControl.props.refreshing).toBe(false);
    await pull();
    expect(requests(rig.sockets.last, "changes")).toHaveLength(2);
    expect(list().props.refreshControl.props.refreshing).toBe(true);
    expect(requests(rig.sockets.last, "diff")).toHaveLength(1); // not before the new listing
    await answer(rig, [file("src/app.ts", 4, 1), file("new.ts", 1, 0, { status: "?" })]);
    expect(list().props.refreshControl.props.refreshing).toBe(false);
    expect(screen.getByText("octet · 2 files · +5 −1")).toBeTruthy();
    expect(within(row("new.ts")).getByText("?")).toBeTruthy();
    expect(requests(rig.sockets.last, "diff")).toHaveLength(2);
    expect(requests(rig.sockets.last, "diff").at(-1)).toMatchObject({ path: "src/app.ts" });
  });

  it("closes a file the new listing no longer has", async () => {
    const rig = await open();
    await answer(rig);
    await tap("src/app.ts");
    await answerDiff(rig, DIFF);
    await pull();
    await answer(rig, [file("README.md")]);
    expect(requests(rig.sockets.last, "diff")).toHaveLength(1);
    expect(screen.queryAllByTestId("diff-line")).toHaveLength(0);
  });

  it("ignores a superseded refusal while a newer request is out", async () => {
    const rig = await open();
    const first = lastReq(rig.sockets.last, "changes");
    await pull();
    expect(requests(rig.sockets.last, "changes")).toHaveLength(2);
    await refuse(rig, "changes", "Superseded; ask again", "busy", first);
    expect(screen.queryByText("Superseded; ask again")).toBeNull();
    await answer(rig);
    expect(row("src/app.ts")).toBeTruthy();
    // An answer to the older request after all is not drawn over the newer one.
    await answer(rig, [file("old.ts")], {}, first);
    expect(screen.queryByText("old.ts")).toBeNull();
  });
});

describe("the list's keys", () => {
  it("keep a file whose path looks like another's diff line apart from that line", async () => {
    const rig = await open();
    await answer(rig, [file("a"), file("a\n0"), file("a\nloading")]);
    await tap("a");
    await answerDiff(rig, "@@ -1 +1 @@\n+x\n");
    expect(screen.getAllByTestId("diff-line")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^a/ })).toHaveLength(3);
  });

  it("opening another file keys no line of an open diff again", async () => {
    const rig = await open();
    await answer(rig, [file("a"), file("b")]);
    await tap("a");
    await answerDiff(rig, "@@ -1 +1 @@\n+x\n+y\n");
    const keys = jest.spyOn(changesWords, "rowKey");
    const rows = jest.spyOn(changesWords, "diffRows");
    await tap("b");
    expect(keys.mock.calls.filter((call) => typeof call[1] === "number")).toHaveLength(0);
    expect(rows).not.toHaveBeenCalled();
  });
});

describe("refusals", () => {
  it("an opening while the listing has failed says to ask for the changes again", async () => {
    const rig = await open();
    await answer(rig);
    await pull();
    await refuse(rig, "changes", "Git is busy; try again", "busy");
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toHaveLength(0);
    expect(screen.getByText(ASK_AGAIN)).toBeTruthy();
    expect(screen.queryByText(LOADING_DIFF)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await flush();
    expect(screen.queryByText(ASK_AGAIN)).toBeNull();
    await answer(rig);
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
  });

  it("the not-a-repository words under another code are an ordinary refusal", async () => {
    const rig = await open();
    await refuse(rig, "changes", "This folder isn't a git repository", "invalid");
    expect(screen.getByText("This folder isn't a git repository")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows the hub's words in fg, with Try again", async () => {
    const rig = await open();
    await refuse(rig, "changes", "Git is busy; try again", "busy");
    const words = screen.getByText("Git is busy; try again");
    expect(tones("fg")).toContain(look(words).color);
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await flush();
    expect(requests(rig.sockets.last, "changes")).toHaveLength(2);
    expect(screen.queryByText("Git is busy; try again")).toBeNull();
    await answer(rig);
    expect(row("src/app.ts")).toBeTruthy();
  });

  it("a folder that is not a repository is the screen's empty state", async () => {
    const rig = await open();
    await refuse(rig, "changes", "This folder isn't a git repository", "unavailable");
    expect(screen.getByText("This folder isn't a git repository")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText("Branch")).toBeNull();
    expect(screen.queryByText("Loading changes…")).toBeNull();
  });
});

describe("offline", () => {
  it("greys the screen and takes no tap or pull until the Mac is back, then lists again", async () => {
    const rig = await open();
    await answer(rig);
    await act(async () => rig.sockets.last.drop());
    expect(look(screen.getByTestId("changes-body")).opacity).toBe(0.6);
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(row("src/app.ts"));
    await flush();
    // The pull stays, and does nothing: taking it away remounts the list's rows on iOS (the scroll
    // view's children change), and FlashList's scroll anchor then drew them a million points down,
    // after every trip to the background. The simulator shows the rows; jest pins that it stays.
    expect(list().props.refreshControl).toBeDefined();
    const asked = rig.sockets.all.flatMap((socket) => requests(socket, "changes")).length;
    await pull();
    expect(rig.sockets.all.flatMap((socket) => requests(socket, "changes"))).toHaveLength(asked);
    expect(list().props.refreshControl.props.refreshing).toBe(false);
    // The listing on the old link is gone with it: back, the screen asks again before any diff.
    await act(async () => {
      rig.clock.advance(60_000);
      rig.sockets.last.open();
      rig.sockets.last.receive({ type: "welcome", device: "iPhone" });
      rig.clock.advance(50);
    });
    await flush();
    expect(look(screen.getByTestId("changes-body")).opacity).toBeUndefined();
    expect(requests(rig.sockets.last, "changes")).toHaveLength(1); // the new socket's own
    expect(requests(rig.sockets.last, "diff")).toHaveLength(0);
    await tap("src/app.ts");
    expect(requests(rig.sockets.last, "diff")).toHaveLength(0); // the listing is not in yet
    await answer(rig);
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
  });
});

describe("the Checks card", () => {
  it("says no tests ran", async () => {
    const rig = await open();
    await answer(rig);
    expect(within(screen.getByTestId("checks")).getByText(NO_TESTS)).toBeTruthy();
  });

  it("passes with the last test command done, and fails with one that failed", async () => {
    const rig = await open();
    await answer(rig);
    await feed(tool("t1", "Bash", "cargo test -p octet-hub", "done"));
    const checks = () => within(screen.getByTestId("checks"));
    expect(checks().getByText("✓")).toBeTruthy();
    expect(tones("accent")).toContain(look(checks().getByText("✓")).color);
    expect(checks().getByText(/cargo test -p octet-hub/)).toBeTruthy();
    await feed(tool("t2", "Bash", "npm test", "failed"));
    expect(checks().getByText("✗")).toBeTruthy();
    expect(tones("amber")).toContain(look(checks().getByText("✗")).color);
    expect(checks().getByText(/npm test/)).toBeTruthy();
  });

  it("does not count a command that is not a test", async () => {
    const rig = await open();
    await answer(rig);
    await feed(tool("t1", "Bash", "cargo build", "done"));
    expect(within(screen.getByTestId("checks")).getByText(NO_TESTS)).toBeTruthy();
  });
});

describe("the Branch card", () => {
  it("is the branch and how far ahead it is", async () => {
    const rig = await open();
    await answer(rig, FILES, { branch: "feat/x", upstream: "origin/feat/x", ahead: 2 });
    const branch = within(screen.getByTestId("branch"));
    expect(branch.getByText("feat/x")).toBeTruthy();
    expect(branch.getByText("2 ahead of origin/feat/x")).toBeTruthy();
  });

  it("is uncommitted changes, clean, or detached", async () => {
    const rig = await open();
    await answer(rig, FILES);
    expect(within(screen.getByTestId("branch")).getByText("uncommitted changes")).toBeTruthy();
    await pull();
    await answer(rig, [], { branch: null, upstream: null });
    expect(within(screen.getByTestId("branch")).getByText("detached")).toBeTruthy();
    expect(within(screen.getByTestId("branch")).getByText("clean")).toBeTruthy();
  });
});

describe("the ways there", () => {
  it("opens with the file in the route expanded", async () => {
    const rig = await open({ file: "/Users/me/Projects/octet/src/app.ts" });
    await answer(rig);
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ expanded: true });
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts" })]);
  });

  it("opens with nothing expanded when the file is not listed", async () => {
    const rig = await open({ file: "/Users/me/Projects/octet/gone.ts" });
    await answer(rig);
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ expanded: false });
    expect(requests(rig.sockets.last, "diff")).toHaveLength(0);
  });

  it("a file-edit tool entry ends in view ›, which opens Changes with that file expanded", async () => {
    const rig = await launch(`/session/${encodeURIComponent(k(SESSION))}`, { "session/[id]": Session, changes: Changes, usage: Usage }, [A()]);
    await flush();
    await feed(tool("e1", "Read", "/Users/me/Projects/octet/README.md", "done"), tool("e2", "Edit", "/Users/me/Projects/octet/src/app.ts", "done"));
    // A tools entry that edited nothing has no link.
    expect(screen.getAllByRole("button", { name: /^View changes/ })).toHaveLength(1);
    const view = screen.getByRole("button", { name: "View changes to app.ts" });
    expect(screen.getByText("view ›")).toBeTruthy();
    expect(tones("accent")).toContain(look(screen.getByText("view ›")).color);
    const style = StyleSheet.flatten(view.props.style) as { minHeight?: number; minWidth?: number };
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(style.minWidth).toBeGreaterThanOrEqual(44);
    await fireEvent.press(view);
    await flush();
    expect(rig.view.getPathname()).toBe("/changes");
    await answer(rig);
    expect(row("src/app.ts").props.accessibilityState).toMatchObject({ expanded: true });
    expect(requests(rig.sockets.last, "diff")).toEqual([expect.objectContaining({ path: "src/app.ts", session: SESSION })]);
  });

  it("Usage has a Changes › row", async () => {
    const rig = await launch("/", { changes: Changes, usage: Usage }, [A()]);
    await act(async () => router.push({ pathname: "/usage", params: { id: k(SESSION) } }));
    await flush();
    expect(screen.getByText("Changes ›")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    await flush();
    expect(rig.view.getPathname()).toBe("/changes");
    expect(requests(rig.sockets.last, "changes").at(-1)).toMatchObject({ session: SESSION });
  });

  it("Session info has a Changes › row", async () => {
    const rig = await launch(`/session/${encodeURIComponent(k(SESSION))}`, { "session/[id]": Session, changes: Changes, usage: Usage }, [A()]);
    await flush();
    await fireEvent.press(screen.getByTestId("convo-title"));
    await fireEvent.press(screen.getByRole("button", { name: "Session info, a1b2c3" }));
    await act(async () => void jest.advanceTimersByTime(MENU_DISMISS_MS + 50));
    expect(screen.getByText("Changes ›")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Changes" }));
    await flush();
    expect(rig.view.getPathname()).toBe("/changes");
    expect(requests(rig.sockets.last, "changes").at(-1)).toMatchObject({ session: SESSION });
  });
});
