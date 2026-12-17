// Push registration across the Macs: turning notifications or one kind on and off on every Mac,
// each link's registration after its ready and a token rotation, and the one queue all of them
// wait their turn in.
import { Refusal } from "../client/HubClient";
import { DENIED, askForToken, currentToken } from "../notifications";
import { DEFAULT_PUSH_KINDS, NOT_SAVED, loadSettings, updateSettings } from "../persist";
import type { PushKinds } from "../protocol";
import { UNREACHABLE, WRONG } from "../words";
import type { MacLink } from "./macLink";

/** The outcome of turning notifications on or off: done, or the words for why not. */
export type PushResult = { ok: true } | { ok: false; message: string };

/** What the registrar needs of the Fleet that owns it. */
export interface PushHost {
  /** The links, in the pairings' order, as they are at each call. */
  links: () => readonly MacLink[];
  /** `message` about `link`'s Mac, with its name in front when there are several Macs. */
  named: (link: MacLink, message: string) => string;
}

/** Whether any kind of push is wanted. */
const anyKind = (kinds: PushKinds): boolean => kinds.approvals || kinds.errors || kinds.turns;

/** The words for a failed command: the hub's own, else a plain one. */
const wordsOf = (error: unknown): string => (error instanceof Refusal ? error.message : WRONG);

/**
 * This phone's push registration with every Mac: one choice for all of them. Every job (turning
 * notifications or a kind on or off, a link's registration after its ready or a token rotation)
 * waits its turn, so that each Mac ends with the last one asked for.
 */
export class PushRegistrar {
  /** Push registrations wait their turn, so that each Mac ends with the last one asked for. */
  private pushQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly host: PushHost) {}

  /** Turns notifications on: permission, the token, each Mac's ack, and only then the setting.
   * The kinds sent are the saved ones (the defaults when none is on). The answer is the words to
   * show when no Mac took it; a Mac that did not is named in its notice. Nothing is saved when
   * none did. A link that is coming back is waited for, briefly. */
  async turnOn(): Promise<PushResult> {
    if (this.host.links().length === 0) return { ok: false, message: UNREACHABLE };
    const got = await askForToken();
    if (!got.ok) return got;
    return this.inTurn(async () => {
      const saved = (await loadSettings()).pushKinds;
      return this.pushAll(got.token, anyKind(saved) ? saved : DEFAULT_PUSH_KINDS);
    });
  }

  /**
   * Turns one kind of push on or off. Each Mac is sent the token with all three kinds, and the
   * kinds are saved only on an ack. With notifications off, turning a kind on turns them on
   * through the permission flow, with the Mac's defaults (approvals and errors) plus this kind,
   * whatever kinds were kept from before; with them on, the token is the current one and the
   * phone's permission is never asked again. Turning the last kind off is turning notifications
   * off: a null token. The answer is the words to show when no Mac took it; the saved kinds are
   * then as they were.
   */
  async setKind(kind: keyof PushKinds, on: boolean): Promise<PushResult> {
    if (this.host.links().length === 0) return { ok: false, message: UNREACHABLE };
    return this.inTurn(async () => {
      const saved = await loadSettings();
      const next: PushKinds = { ...(saved.notifications ? saved.pushKinds : DEFAULT_PUSH_KINDS), [kind]: on };
      if (!anyKind(next)) return this.pushAll(null, next);
      const got = saved.notifications ? await currentToken() : await askForToken();
      if (!got.ok) return got;
      return this.pushAll(got.token, next);
    });
  }

  /** Runs `job` after every push job before it, whether those worked or not. */
  inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.pushQueue.then(job, job);
    this.pushQueue = run.catch(() => undefined);
    return run;
  }

  /** Sends every Mac `register_push`, one after the other (each waited for briefly while it comes
   * back), and, when at least one acked, saves the setting: on when there is a token, else off;
   * and the kinds, when given. A Mac that did not ack keeps its words in its notice; one that
   * missed a turn-off is told on its next ready. Runs inside `inTurn`. */
  private async pushAll(token: string | null, kinds: PushKinds | null): Promise<PushResult> {
    const targets = [...this.host.links()];
    if (targets.length === 0) return { ok: false, message: UNREACHABLE };
    // Every link that is coming back is waited for at once; each is sent its turn as it comes.
    const ready = targets.map((l) => l.whenReady());
    const results: PushResult[] = [];
    for (const [i, link] of targets.entries()) results.push(await this.register(link, (await ready[i]) ?? false, token, kinds));
    const failed = targets.flatMap((link, i) => {
      const r = results[i];
      return r && !r.ok && !link.gone ? [{ link, message: r.message }] : [];
    });
    const reached = targets.filter((link, i) => results[i]?.ok === true && !link.gone);
    if (reached.length === 0) {
      return { ok: false, message: failed.length > 0 ? failed.map((f) => this.host.named(f.link, f.message)).join("\n") : UNREACHABLE };
    }
    // The Macs that answered have the change; if the save fails the setting lags them, and the
    // user is told so.
    const saved = await updateSettings(() => ({ notifications: token !== null, ...(kinds ? { pushKinds: kinds } : {}) }));
    for (const link of reached) {
      link.owesOff = false;
      link.notify(null);
    }
    for (const { link, message } of failed) {
      if (token === null) link.owesOff = true;
      link.notify(message);
    }
    return saved ? { ok: true } : { ok: false, message: NOT_SAVED };
  }

  /** Sends `link`'s Mac `register_push` (with `kinds`, when given and there is a token), once
   * `ready`. Saves nothing: `pushAll` saves the setting once every Mac has had its turn. */
  private async register(link: MacLink, ready: boolean, token: string | null, kinds: PushKinds | null): Promise<PushResult> {
    if (!ready || link.gone) return { ok: false, message: UNREACHABLE };
    try {
      // "No token" says everything: kinds are saved, but not sent with it.
      await link.client.request(token !== null && kinds ? { type: "register_push", token, kinds } : { type: "register_push", token });
    } catch (error) {
      return { ok: false, message: wordsOf(error) };
    }
    // An ack that comes after the unpair is for a pairing that is gone.
    return link.gone ? { ok: false, message: UNREACHABLE } : { ok: true };
  }

  /** Registers the current push token with `link`'s Mac, if the user turned notifications on;
   * with them off, tells a Mac that missed the turn-off. Runs after each ready and on a token
   * rotation. A hub refusal shows on Settings; a link that dropped is no news, the next ready
   * tries again. With the permission taken away in the phone's settings, the Mac is told "no
   * token" (it would push to a phone that shows nothing) and the setting stays on, so a
   * permission given back registers again on the next ready. */
  syncLink(link: MacLink): Promise<void> {
    const { client } = link;
    return this.inTurn(async () => {
      if (link.gone) return;
      if (!(await loadSettings()).notifications) {
        if (link.owesOff && client.state === "ready") await this.sendOff(link);
        return;
      }
      const got = await currentToken();
      // The user may have turned it off while the token was coming; the kinds are read again
      // too, since they may have changed.
      const settings = await loadSettings();
      if (!settings.notifications) return;
      if (link.gone || client.state !== "ready") return;
      if (!got.ok) {
        if (got.message === DENIED) {
          await client.request({ type: "register_push", token: null }).catch(() => undefined);
          if (link.gone) return;
        }
        link.notify(got.message);
        return;
      }
      try {
        // The phone's kinds are the truth: a Mac that still has the ones from before kinds
        // existed (all three on) is brought to them.
        await client.request({ type: "register_push", token: got.token, kinds: settings.pushKinds });
        if (!link.gone) link.notify(null);
      } catch (error) {
        if (link.gone) return;
        if (error instanceof Refusal && error.code !== "unsent" && error.code !== "lost") link.notify(error.message);
      }
    });
  }

  /** Tells `link`'s Mac "notifications off", which it missed when they were turned off. */
  private async sendOff(link: MacLink): Promise<void> {
    try {
      await link.client.request({ type: "register_push", token: null });
      if (link.gone) return;
      link.owesOff = false;
      link.notify(null);
    } catch (error) {
      if (!link.gone && error instanceof Refusal && error.code !== "unsent" && error.code !== "lost") link.notify(error.message);
    }
  }
}
