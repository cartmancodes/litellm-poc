// The Changes screen's listing and its diffs: what it asks the Mac for, when, and what it keeps of
// the answers. The screen draws the view (`snapshot`) and passes on taps and pulls; this decides
// everything else.
import { useEffect, useMemo, useSyncExternalStore } from "react";

import {
  BUSY_RETRIES,
  BUSY_RETRY_MS,
  DIFFS_AT_ONCE,
  NOT_A_REPOSITORY,
  NOT_A_REPOSITORY_CODE,
  diffLines,
  diffRows,
  matchFile,
  type ChangeRow,
} from "./changes";
import type { ChangesAnswer, ListedFile } from "./client/answers";
import { Refusal, type Send } from "./client/types";
import type { FileChange } from "./protocol";
import { failure, type Failure } from "./send";
import { timeoutSchedule, type Schedule } from "./util/schedule";

/** What a diff was of: the listed file's lines and status when it was asked for. */
type Stamp = Pick<FileChange, "add" | "del" | "status">;
const sameStamp = (a: Stamp, b: Stamp | undefined): boolean =>
  b !== undefined && a.add === b.add && a.del === b.del && a.status === b.status;

/** A file's diff, by its raw path. A pull forgets them all; any other reload forgets those of
 * closed files and of files whose lines or status changed, and asks again for every open file's,
 * showing the one kept meanwhile (the same counts can hide a new edit). `truncated`: lines past
 * what is drawn. */
export type Diff =
  | { state: "loading" }
  | { state: "ready"; of: Stamp; rows: ChangeRow[]; clipped: boolean; truncated: boolean; binary: boolean }
  | { state: "failed"; text: string };

export interface Listing {
  /** `loading` until the first answer; `norepo` when the workspace is not in a repository. */
  state: "loading" | "ready" | "norepo";
  frame: ChangesAnswer | null;
  /** Whether a load that follows an earlier one is out (the pull spinner). */
  pulling: boolean;
  failed: Failure | null;
}

/** What the screen draws. Each part keeps its identity until it changes. */
export interface ChangesView {
  listing: Listing;
  /** The open files, by raw path. */
  expanded: ReadonlySet<string>;
  diffs: ReadonlyMap<string, Diff>;
  /** The newest listing's branch, for the commit toast; null when HEAD is detached. */
  branch: string | null;
}

/** A diff waiting for its turn: the raw path, how often the Mac was too busy for it, and the
 * listing (`loadId`) it was asked under. */
interface Ask {
  raw: string;
  tries: number;
  under: number;
}

const LOADING: Diff = { state: "loading" };
const NONE: ReadonlySet<string> = new Set();
const NO_DIFFS: ReadonlyMap<string, Diff> = new Map();

/**
 * The listing and the diffs of one session's Changes screen, opened on route file `file` (a
 * tool's target; "" for none).
 *
 * The hub lets a phone ask for a diff only of a path its last `changes` answer on this connection
 * listed, exactly as listed, so the loader asks for the listing whenever the link is (again)
 * ready, asks for diffs only once it is in, and asks by the raw path. Diffs are asked for at most
 * `DIFFS_AT_ONCE` at a time, in the order the files were opened; one the hub was too busy for is
 * asked for again after `BUSY_RETRY_MS`, ahead of the others, at most `BUSY_RETRIES` times.
 *
 * `stop()` halts it until the next `online` call, if any: nothing waits, no timer is left, and no
 * answer that comes later changes the view or is told; `load` and `toggle` do nothing. Any
 * `online` call after a stop, ready or not, starts it again, as a screen's effects run twice
 * under React's strict mode (mount, cleanup, mount).
 */
export class ChangesLoader {
  private readonly session: string;
  private readonly file: string;
  private readonly send: Send;
  private readonly schedule: Schedule;

  private view: ChangesView = {
    listing: { state: "loading", frame: null, pulling: false, failed: null },
    expanded: NONE,
    diffs: NO_DIFFS,
    branch: null,
  };
  private readonly listeners = new Set<() => void>();
  /** Calls in progress, and whether the view changed in them: listeners hear once, at the end. */
  private depth = 0;
  private changed = false;
  private stopped = false;

  /** The newest `changes` request; an answer or refusal to an older one is dropped (the hub's
   * "Superseded; ask again" among them). */
  private loadId = 0;
  /** The newest listing came on this connection: diffs may be asked for. */
  private fresh = false;
  /** The route's file was looked for in a listing. */
  private routed = false;
  /** The newest listing's files, by raw path. */
  private listed: ReadonlyMap<string, ListedFile> = new Map();
  /** Diffs waiting for room, oldest first; how many are out; and the pauses before a busy one is
   * asked for again. Any load clears the queue and the pauses: it asks again for what it needs. */
  private queue: Ask[] = [];
  private inFlight = 0;
  private readonly pauses = new Set<() => void>();

  constructor(o: { session: string; file: string; send: Send; schedule?: Schedule }) {
    this.session = o.session;
    this.file = o.file;
    this.send = o.send;
    this.schedule = o.schedule ?? timeoutSchedule;
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  /** The view: the same object until something in it changes. */
  readonly snapshot = (): ChangesView => this.view;

  /** The link is ready (asks for the listing: the hub forgot it with the old connection, and the
   * workspace may have changed meanwhile) or not (nothing waits to go, a busy one's retry
   * included; the next listing asks again for every open file's diff). */
  online(ready: boolean): void {
    this.stopped = false;
    if (ready) {
      this.load(false);
      return;
    }
    this.fresh = false;
    this.forgetQueue();
  }

  /** Asks the Mac for the listing. Reading is safe to repeat, so a failure offers Try again. A
   * pull forgets every diff; any other reload keeps only the open files' that are in, to show
   * until they are asked for again. Every open file's is asked for again once the listing is in. */
  load(pull: boolean): void {
    if (this.stopped) return;
    this.batch(() => {
      const mine = ++this.loadId;
      this.fresh = false;
      this.forgetQueue();
      this.keepDiffs((d, raw) => !pull && d.state === "ready" && this.view.expanded.has(raw));
      const l = this.view.listing;
      const pulling = pull && l.state === "ready";
      if (l.pulling !== pulling || l.failed !== null) this.patch({ listing: { ...l, pulling, failed: null } });
      this.send({ type: "changes", session: this.session }).then(
        (frame) => this.batch(() => this.listingIn(mine, frame)),
        (error: unknown) => this.batch(() => this.listingRefused(mine, error)),
      );
    });
  }

  /** A tap opens a file (by its raw path) and asks for its diff, once per opening: a diff that
   * came is kept, one that failed is asked for again. Before the listing is in, the diff waits for
   * it. */
  toggle(raw: string): void {
    if (this.stopped) return;
    this.batch(() => {
      const next = new Set(this.view.expanded);
      const diff = this.view.diffs.get(raw);
      if (next.delete(raw)) {
        if (diff?.state === "failed") this.setDiff(raw, null);
        this.patch({ expanded: next });
        return;
      }
      next.add(raw);
      this.patch({ expanded: next });
      if (this.fresh && (diff === undefined || diff.state === "failed")) this.askDiff(raw);
      else if (diff?.state === "failed") this.setDiff(raw, null);
    });
  }

  /** Halts the loader until the next `online` call (see the class's comment): the queue and every
   * pause are dropped, and answers still out change nothing. */
  stop(): void {
    this.stopped = true;
    this.fresh = false;
    this.forgetQueue();
    this.changed = false;
  }

  /** The newest listing is in: its files, its branch, the open files it still has (and the
   * route's file, from the first listing), and their diffs asked for. */
  private listingIn(mine: number, frame: ChangesAnswer): void {
    if (this.stopped || this.loadId !== mine) return;
    const byRaw = new Map(frame.files.map((f) => [f.raw, f]));
    this.listed = byRaw;
    // A kept diff of a file whose lines or status changed is of an older file.
    this.keepDiffs((d, raw) => d.state === "ready" && sameStamp(d.of, byRaw.get(raw)));
    const open = new Set([...this.view.expanded].filter((raw) => byRaw.has(raw)));
    if (!this.routed) {
      this.routed = true;
      const named = this.file === "" ? null : matchFile(frame.files.map((f) => f.path), this.file);
      const hits = named === null ? [] : frame.files.filter((f) => f.path === named);
      if (hits.length === 1 && hits[0]) open.add(hits[0].raw);
    }
    this.fresh = true;
    this.patch({
      expanded: sameSet(open, this.view.expanded) ? this.view.expanded : open,
      listing: { state: "ready", frame, pulling: false, failed: null },
      branch: frame.branch ?? null,
    });
    for (const raw of open) this.askDiff(raw);
  }

  private listingRefused(mine: number, error: unknown): void {
    if (this.stopped || this.loadId !== mine) return;
    if (error instanceof Refusal && error.code === NOT_A_REPOSITORY_CODE && error.message === NOT_A_REPOSITORY) {
      this.patch({ listing: { state: "norepo", frame: null, pulling: false, failed: null } });
      return;
    }
    this.patch({ listing: { ...this.view.listing, pulling: false, failed: failure(error) } });
  }

  /** Asks for the diff of the listed file whose raw path is `raw`, by that path, once there is
   * room. A diff kept of it stays drawn until the new one is in. */
  private askDiff(raw: string): void {
    const under = this.loadId;
    if (!this.listed.has(raw) || this.queue.some((a) => a.raw === raw && a.under === under)) return;
    if (this.view.diffs.get(raw)?.state !== "ready") this.setDiff(raw, LOADING);
    this.queue.push({ raw, tries: 0, under });
    this.pump();
  }

  /** Sends what waits while there is room, and only while the newest listing came on this
   * connection (the hub would refuse any other, and offline nothing can go); one asked under an
   * older listing is dropped. */
  private pump(): void {
    if (!this.fresh) return;
    while (this.inFlight < DIFFS_AT_ONCE) {
      const next = this.queue.shift();
      if (next === undefined) return;
      if (next.under === this.loadId) this.sendDiff(next);
    }
  }

  /** Sends one diff request, by the raw path. An answer to a request from before the newest load
   * is dropped. Busy is asked again after a pause, up to `BUSY_RETRIES` times, then shown. */
  private sendDiff(ask: Ask): void {
    const { raw, under } = ask;
    const of = this.listed.get(raw);
    if (of === undefined) return;
    const stamp: Stamp = { add: of.add, del: of.del, status: of.status };
    this.inFlight += 1;
    const settle = (then: () => void) =>
      this.batch(() => {
        this.inFlight -= 1;
        if (!this.stopped && this.loadId === under) then();
        this.pump();
      });
    this.send({ type: "diff", session: this.session, path: raw }).then(
      (frame) =>
        settle(() => {
          const { lines, truncated } = diffLines(frame.text);
          this.setDiff(raw, { state: "ready", of: stamp, rows: diffRows(raw, lines), clipped: frame.clipped, truncated, binary: frame.binary });
        }),
      (error: unknown) =>
        settle(() => {
          if (error instanceof Refusal && error.code === "busy" && ask.tries < BUSY_RETRIES) {
            const cancel = this.schedule(
              () =>
                this.batch(() => {
                  this.pauses.delete(cancel);
                  if (this.stopped || this.loadId !== under) return;
                  this.queue.unshift({ ...ask, tries: ask.tries + 1 });
                  this.pump();
                }),
              BUSY_RETRY_MS,
            );
            this.pauses.add(cancel);
            return;
          }
          this.setDiff(raw, { state: "failed", text: failure(error).text });
        }),
    );
  }

  private forgetQueue(): void {
    this.queue = [];
    for (const cancel of this.pauses) cancel();
    this.pauses.clear();
  }

  private setDiff(raw: string, diff: Diff | null): void {
    const diffs = this.view.diffs;
    if (diff === null ? !diffs.has(raw) : diffs.get(raw) === diff) return;
    const next = new Map(diffs);
    if (diff === null) next.delete(raw);
    else next.set(raw, diff);
    this.patch({ diffs: next });
  }

  private keepDiffs(keep: (diff: Diff, raw: string) => boolean): void {
    const kept = [...this.view.diffs].filter(([raw, d]) => keep(d, raw));
    if (kept.length !== this.view.diffs.size) this.patch({ diffs: new Map(kept) });
  }

  /** A new view with `next`'s parts, when any of them is another than the view's. */
  private patch(next: Partial<ChangesView>): void {
    const keys = Object.keys(next) as (keyof ChangesView)[];
    if (keys.every((key) => next[key] === this.view[key])) return;
    this.view = { ...this.view, ...next };
    this.changed = true;
  }

  /** Runs `fn`; the listeners hear of any change once, when the outermost call ends. */
  private batch(fn: () => void): void {
    this.depth += 1;
    try {
      fn();
    } finally {
      this.depth -= 1;
      if (this.depth === 0 && this.changed) {
        this.changed = false;
        if (!this.stopped) for (const listener of [...this.listeners]) listener();
      }
    }
  }
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));

/** The Changes screen's loader for `session`, opened on route file `file`: one per session and
 * file, told whether the link is `ready`, and stopped when the screen goes or the session
 * changes. `send` is the session's, the same while the session is. */
export function useChangesLoader(session: string, file: string, send: Send, ready: boolean): { view: ChangesView; loader: ChangesLoader } {
  const loader = useMemo(() => new ChangesLoader({ session, file, send }), [session, file, send]);
  useEffect(() => {
    loader.online(ready);
  }, [loader, ready]);
  useEffect(() => () => loader.stop(), [loader]);
  const view = useSyncExternalStore(loader.subscribe, loader.snapshot, loader.snapshot);
  return { view, loader };
}
