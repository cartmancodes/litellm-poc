// For the Conversation header's tests (src/components/ConvoHeader.*.test.tsx): the session under
// test and its catalog, the header as the Conversation draws it, and the ways to its menu and Session
// info. Not imported by the app.
import { act, fireEvent, screen } from "@testing-library/react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { StyleSheet } from "react-native";

import { type BatchItem } from "../client/HubClient";
import { ConvoHeader } from "../components/ConvoHeader";
import { MENU_DISMISS_MS } from "../components/ModelModeMenu";
import type { CatalogInfo, Phase, SessionInfo } from "../protocol";
import { octetStore } from "../store";
import { applyM, k } from "./keys";
import { info } from "./builders";
import { type Rig } from "./controlsRig";
import { flush } from "./ui";

export const auth = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;

export const CATALOG: CatalogInfo = {
  modes: ["ask", "accept-edits", "auto", "full-access"],
  current_mode: "ask",
  models: [
    { engine: "claude", selection: "sonnet", name: "Sonnet", id: "claude-sonnet-5" },
    { engine: "claude", selection: "opus", name: "Opus", id: "claude-opus-5" },
    { engine: "codex", selection: "gpt", name: "GPT", id: "gpt-6" },
    { engine: "claude", selection: "haiku", name: "Haiku", id: "claude-haiku-5" },
  ],
  current: { engine: "claude", selection: "sonnet" },
};

/** The session's hub id, and the store's key of it on the one Mac. */
export const RAW = "a1b2c3d4e5";
export const SESSION = k(RAW);

/** The session under test: `RAW`, in a workspace named "octet". */
export const subject = (extra: Partial<SessionInfo> = {}): SessionInfo => info(RAW, { workspace: "/Users/me/Projects/octet", ...extra });

/** The store, as the hub would fill it: the session listed and, when given, its catalog. */
export async function hear(catalog: CatalogInfo | null, extra: Partial<SessionInfo> = {}) {
  const frames: object[] = [{ v: 1, type: "sessions", sessions: [subject(extra)] }];
  if (catalog) frames.push({ v: 1, type: "catalog", session: RAW, catalog });
  await act(async () => void applyM(octetStore, frames as BatchItem[]));
}

export interface Opts {
  onUsage?: () => void;
  live?: boolean;
  phase?: Phase;
  offline?: boolean;
  approval?: boolean;
  focused?: boolean;
  onCovered?: (covered: boolean) => void;
}
export const header = (r: Rig, o: Opts = {}) => (
  <ConvoHeader
    session={SESSION}
    send={r.send}
    top={0}
    live={o.live ?? true}
    offline={o.offline ?? false}
    approval={o.approval ?? false}
    focused={o.focused ?? true}
    phase={o.phase}
    onCovered={o.onCovered ?? noop}
    onUsage={o.onUsage ?? noop}
    onChanges={noop}
  />
);
export const noop = () => undefined;

export const button = (name: string | RegExp) => screen.queryByRole("button", { name });
export const press = async (name: string | RegExp) => {
  await fireEvent.press(screen.getByRole("button", { name }));
  await flush(0);
};
export const title = () => screen.getByRole("button", { name: /^octet, / });
export const openMenu = async () => {
  await fireEvent.press(title());
  await flush(0);
};
/** Session info, by way of the ▾ menu, once the menu's Modal has gone. */
export const openInfo = async () => {
  await openMenu();
  await press("Session info, a1b2c3");
  await flush(MENU_DISMISS_MS + 50);
};
export const color = (node: { props: { style?: unknown } }): unknown =>
  (StyleSheet.flatten(node.props.style as never) as { color?: unknown } | undefined)?.color;
