// For the Changes screen's tests (src/screens/changes.*.test.tsx): the screen opened over the Inbox
// for one session, the Mac's answers to its requests, its rows, and the session's frames. Not
// imported by the app.
import { act, fireEvent, screen } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import Changes from "../../app/changes";
import Usage from "../../app/usage";
import * as changesWords from "../changes";
import type { BatchItem } from "../client/HubClient";
import type { FileChange, SessionInfo, ToolData } from "../protocol";
import { launch, type Rig } from "./screenRig";
import { octetStore } from "../store";
import { applyM, k } from "./keys";
import { info, journal } from "./builders";
import { lastReq, requests } from "./replies";
import { flush } from "./ui";
import { dark, light, type Theme } from "../theme";

export const { ASK_AGAIN, BINARY_NOTE, CLIPPED_NOTE, LOADING_DIFF, NO_TESTS } = changesWords;

export const SESSION = "a1b2c3d4";
export const A = (extra: Partial<SessionInfo> = {}) => info(SESSION, { workspace: "/Users/me/Projects/octet", ...extra });

export const tones = (role: keyof Theme) => [dark[role], light[role]];
export type Look = { color?: unknown; backgroundColor?: unknown; textDecorationLine?: unknown; opacity?: unknown; width?: number };
export const look = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Look;

export const file = (path: string, add = 3, del = 1, extra: Partial<FileChange> = {}): FileChange => ({ path, add, del, binary: false, status: "M", ...extra });
export const FILES = [file("src/app.ts", 3, 1), file("README.md", 20, 0, { status: "A" })];

/** The app on the Inbox, then Changes on top of it for `id`. */
export async function open(params: Record<string, string> = {}, list: SessionInfo[] = [A()]) {
  const rig = await launch("/", { changes: Changes, usage: Usage }, list);
  await act(async () => router.push({ pathname: "/changes", params: { id: k(SESSION), ...params } }));
  await flush();
  return rig;
}

/** The Mac answers the newest `changes` request. */
export async function answer(rig: Rig, files: FileChange[] = FILES, extra: object = {}, req = lastReq(rig.sockets.last, "changes")) {
  await act(async () => {
    rig.sockets.last.receive({ type: "changes", req, branch: "main", upstream: "origin/main", ahead: 0, behind: 0, files, more: 0, ...extra });
  });
  await flush();
}
/** The Mac answers the newest `diff` request. */
export async function answerDiff(rig: Rig, text: string, extra: object = {}) {
  const sent = requests(rig.sockets.last, "diff").at(-1);
  await act(async () => {
    rig.sockets.last.receive({ type: "diff", req: Number(sent?.req), path: sent?.path, text, clipped: false, binary: false, ...extra });
  });
  await flush();
}
export async function refuse(rig: Rig, type: string, reason: string, code: string, req = lastReq(rig.sockets.last, type)) {
  await act(async () => {
    rig.sockets.last.receive({ type: "refused", req, reason, code });
  });
  await flush();
}
export const row = (path: string) => screen.getByRole("button", { name: new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, `) });
export const tap = async (path: string) => {
  await fireEvent.press(row(path));
  await flush();
};
export const list = () => screen.getByTestId("changes-list");
export async function pull() {
  await act(async () => {
    list().props.refreshControl.props.onRefresh();
  });
  await flush();
}

export const { ev, subscribed } = journal(SESSION, "a-1.jsonl");
export const tool = (id: string, name: string, target: string, phase: ToolData["phase"]) => ev({ type: "tool", data: { id, name, target, phase, detail: "" } });
/** Frames for the session straight into the store, as the hub would deliver them. */
export async function feed(...frames: object[]) {
  await act(async () =>
    void applyM(octetStore, [subscribed(), ...frames].map((f) => ({ v: 1, ...f })) as BatchItem[]),
  );
}

export const DIFF = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,3 +1,3 @@",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "",
].join("\n");
