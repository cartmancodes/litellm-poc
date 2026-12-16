// For the Conversation's tests (src/screens/session.*.test.tsx): the app opened on a Mac that
// lists the given sessions, the frames its hub sends, and the ways in to a session and its sheets.
// Not imported by the app.
import { act, fireEvent } from "@testing-library/react-native";
import { screen } from "expo-router/testing-library";
import { StyleSheet } from "react-native";

import Session from "../../app/session/[id]";
import Usage from "../../app/usage";
import { MENU_DISMISS_MS } from "../components/ModelModeMenu";
import type { SessionInfo, StateInfo, ToolData } from "../protocol";
import { info, journal } from "./builders";
import { launch as launchApp } from "./screenRig";

/** A session in the middle of a turn, as most of these tests open it. */
export const running = (id: string, extra: Partial<SessionInfo> = {}) => info(id, { phase: "running", ...extra });

export const ROUTES = { "session/[id]": Session, usage: Usage };

/** Opens the app connected to a Mac that lists `list`; `at` deep-links straight to a screen. */
export const launch = (list: SessionInfo[], at?: string) => launchApp(at ?? "/", ROUTES, list);
export type Rig = Awaited<ReturnType<typeof launch>>;

/** The hub sends `frames`, then a batch is delivered. */
export async function feed({ sockets, clock }: Rig, ...frames: object[]) {
  await act(async () => {
    for (const frame of frames) sockets.last.receive(frame);
    clock.advance(50);
  });
}

export const { ev, subscribed } = journal("a");
export const other = journal("b");
export const tool = (id: string, name: string, target: string, phase: ToolData["phase"], detail = "") =>
  ev({ type: "tool", data: { id, name, target, phase, detail } });
export const stateFrame = (state: Partial<StateInfo>, session = "a") => ({
  type: "state",
  session,
  state: { phase: "running", queue: [], queued: 0, mode: "ask", approvals: [], ...state },
});

/** Session info of session "a", by way of the ▾ menu and once its Modal has gone. */
export async function openInfo() {
  await fireEvent.press(screen.getByRole("button", { name: /^a, / }));
  await fireEvent.press(screen.getByRole("button", { name: "Session info, a" }));
  await act(async () => void jest.advanceTimersByTime(MENU_DISMISS_MS + 50));
}

/** Taps the card of `id` on the Inbox, on whichever tab it is, and waits for its screen. */
export async function open(rig: Rig, id: string) {
  const name = new RegExp(`^${id}, `);
  for (const tab of [/^Needs you/, /^Running/, /^Done/]) {
    if (screen.queryByRole("button", { name })) break;
    await fireEvent.press(screen.getByRole("tab", { name: tab }));
  }
  await fireEvent.press(screen.getByRole("button", { name }));
  await screen.findByTestId("transcript");
}

export const color = (node: { props: { style?: unknown } }): unknown =>
  (StyleSheet.flatten(node.props.style as never) as { color?: unknown } | undefined)?.color;

type Fiber = { memoizedProps?: Record<string, unknown> | null; return: Fiber | null; type: unknown } | null | undefined;

/** The `onPress` a press of `element` runs, found as RNTL's `fireEvent` finds it: on the element's
 * fiber or the components above it, up to the next host element. */
export function pressHandler(element: { unstable_fiber?: unknown }): (() => void) | undefined {
  for (let fiber = element.unstable_fiber as Fiber; fiber; fiber = fiber.return) {
    const onPress = fiber.memoizedProps?.onPress;
    if (typeof onPress === "function") return onPress as () => void;
    const parent = fiber.return;
    if (!parent || typeof parent.type === "string") return undefined;
  }
  return undefined;
}
