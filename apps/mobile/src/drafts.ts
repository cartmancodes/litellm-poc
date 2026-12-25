// What a session's prompt holds and has not sent (its draft), kept on this phone so that it
// outlives leaving the conversation and the app being closed: in memory, and in AsyncStorage under
// `DRAFTS_KEY`, written a moment after the last change and when the app goes to the background.
// A draft is the user's own words: it is never logged and never sent anywhere. It goes when it is
// sent (the field is cleared), when its session ends, and when its Mac is unpaired. Kept beside
// it are the words the store holds for that prompt (a New session's first prompt waiting for its
// session to connect, or one the Mac did not take, before the field has taken it): a launch finds
// them in the prompt, ahead of the rest. At most `MAX_KEPT` sessions (the latest changed), each
// part at most `PROMPT_LIMIT` characters.
import AsyncStorage from "@react-native-async-storage/async-storage";

import { macOfKey } from "./macs";
import { PROMPT_LIMIT } from "./prompt";
import { hasEnded, type OctetState, type OctetStore } from "./store/core";
import { isObj } from "./util/guards";

export const DRAFTS_KEY = "octet.drafts.v1";
/** Sessions whose draft is kept, at most. */
export const MAX_KEPT = 16;
/** How long after the last change a draft is written. */
export const DRAFT_SAVE_MS = 400;

interface Kept {
  /** The prompt field's words. */
  text?: string;
  /** The store's words for the prompt, not in the field yet: a first prompt waiting for its
   * session, or one the Mac did not take. */
  ahead?: string;
}

/** By session key, the latest changed last. */
let kept = new Map<string, Kept>();
/** Sessions changed since the launch, whose saved draft (from before it) is out of date. */
let touched = new Set<string>();
let loaded = false;
/** The Macs unpaired (or "all", every Mac) before the saved drafts were read: the read skips
 * their saved drafts. */
let unpaired: Set<string> | "all" = new Set();
let loading: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

const clip = (text: string): string => (text.length > PROMPT_LIMIT ? text.slice(0, PROMPT_LIMIT) : text);

/** A saved entry's words for the prompt: the store's (they never went), then the field's. */
const words = (k: Kept): string => [k.ahead, k.text].filter((t): t is string => !!t).join("\n");

/** Session `session`'s draft: what its prompt field held, "" for none. (The store's words for
 * it reach the field from the store; from before the launch, they are part of this.) */
export const draftOf = (session: string): string => kept.get(session)?.text ?? "";

/** `fn` is called when the saved drafts have been read. Returns how to stop. */
export function subscribeDrafts(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function change(session: string, patch: Kept): void {
  touched.add(session);
  const next: Kept = { ...kept.get(session), ...patch };
  kept.delete(session); // the latest changed goes last
  if (next.text || next.ahead) kept.set(session, next);
  for (const oldest of kept.keys()) {
    if (kept.size <= MAX_KEPT) break;
    kept.delete(oldest);
  }
  schedule();
}

/** The prompt field of `session` now holds `text`; "" forgets its words. */
export function keepDraft(session: string, text: string): void {
  const next = text === "" ? undefined : clip(text);
  if (kept.get(session)?.text === next) return;
  change(session, { text: next });
}

/** The store's words for each prompt, kept beside the field's: its waiting first prompts and
 * its drafts, for the sessions that have not ended. */
function mirror(st: OctetState): void {
  const sessions = new Set([...st.firsts.keys(), ...st.drafts.keys()]);
  for (const [session, k] of kept) if (k.ahead !== undefined) sessions.add(session);
  for (const session of sessions) {
    const ahead = hasEnded(st, session)
      ? ""
      : [st.firsts.get(session), st.drafts.get(session)].filter((t): t is string => !!t).join("\n");
    const next = ahead === "" ? undefined : clip(ahead);
    if (kept.get(session)?.ahead !== next) change(session, { ahead: next });
  }
}

/** Forgets the drafts of the sessions `drop` picks. */
function forget(drop: (session: string) => boolean): void {
  let any = false;
  for (const session of [...kept.keys()]) {
    if (!drop(session)) continue;
    kept.delete(session);
    touched.add(session);
    any = true;
  }
  if (any) schedule();
}

/** Forgets the drafts of Mac `mac`'s sessions (it was unpaired), or with no Mac every draft. */
export function forgetDraftsOf(mac?: string): void {
  forget((session) => mac === undefined || macOfKey(session) === mac);
  if (loaded) return;
  if (mac === undefined) unpaired = "all";
  else if (unpaired !== "all") unpaired.add(mac);
}

/** Whether `session`'s saved draft was unpaired before the read. */
const wasUnpaired = (session: string): boolean => unpaired === "all" || unpaired.has(macOfKey(session) ?? "");

function schedule(): void {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => void saveDrafts(), DRAFT_SAVE_MS);
}

/** Writes the drafts now (the app is going to the background). Nothing before they were read:
 * the write would lose the saved ones. A failed write is tried again at the next change. */
export async function saveDrafts(): Promise<void> {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  if (!loaded) return;
  const entries = [...kept].map(([session, k]) => ({ session, ...k }));
  try {
    await AsyncStorage.setItem(DRAFTS_KEY, JSON.stringify(entries));
  } catch {
    // Kept in memory; the next change writes again.
  }
}

/** The saved entries that are whole: a session key, and its words; the last `MAX_KEPT`. */
function parse(raw: string | null): [string, Kept][] {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const out: [string, Kept][] = [];
  for (const item of value as unknown[]) {
    if (!isObj(item) || typeof item.session !== "string" || macOfKey(item.session) === null) continue;
    const text = typeof item.text === "string" && item.text !== "" ? clip(item.text) : undefined;
    const ahead = typeof item.ahead === "string" && item.ahead !== "" ? clip(item.ahead) : undefined;
    // The store's words from before the launch never went (a first prompt that was waiting when
    // the app closed, say): they are the prompt's now, ahead of the field's.
    const saved = words({ text, ahead });
    if (saved !== "") out.push([item.session, { text: clip(saved) }]);
  }
  return out.slice(-MAX_KEPT);
}

/** The store being followed, and how to stop. */
let following: (() => void) | null = null;

/** Follows `store`: its words for each prompt are kept, and the drafts of its sessions that end
 * are forgotten. */
function follow(store: OctetStore): void {
  following?.();
  const ended = (st: OctetState) => forget((session) => hasEnded(st, session));
  mirror(store.getState());
  following = store.subscribe((st, before) => {
    if (st.firsts !== before.firsts || st.drafts !== before.drafts) mirror(st);
    if (st.slices !== before.slices || st.listed !== before.listed) ended(st);
  });
}

/**
 * Follows `store`, and reads the saved drafts once. A draft changed since the launch keeps its
 * new words. Every caller shares the one read.
 */
export function loadDrafts(store: OctetStore): Promise<void> {
  if (loading) return loading;
  const mine = generation;
  follow(store);
  loading = (async () => {
    let raw: string | null = null;
    try {
      raw = await AsyncStorage.getItem(DRAFTS_KEY);
    } catch {
      // Unreadable: the drafts of this launch only, and nothing written over the saved ones.
      unpaired = new Set();
      return;
    }
    if (mine !== generation) return;
    const next = new Map<string, Kept>();
    for (const [session, k] of parse(raw)) if (!touched.has(session) && !wasUnpaired(session)) next.set(session, k);
    for (const [session, k] of kept) next.set(session, k);
    kept = next;
    unpaired = new Set();
    loaded = true;
    forget((session) => hasEnded(store.getState(), session));
    schedule();
    listeners.forEach((fn) => fn());
  })();
  return loading;
}

/** Forgets what is held in memory, as a new launch has it (tests). */
export function forgetDrafts(): void {
  generation++;
  following?.();
  following = null;
  kept = new Map();
  touched = new Set();
  unpaired = new Set();
  loaded = false;
  loading = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
