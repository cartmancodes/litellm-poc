# Mobile Maintainability and Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `apps/mobile` cheaper to change and remove the repeated work on its hot paths, without changing what the app does.

**Architecture:** Behaviour-preserving refactors in seven phases, each of which ships on its own. Guardrails and shared test support come first, so every later step is fenced and cheap to verify. Then come the leaf helpers and dead code, the measured performance fixes, the shared UI pieces, and last the splits of the large classes and screens along seams the tests already follow. Every extracted unit is a plain module or hook with its own test, in the style `src/start.ts`, `src/activityModel.ts` and `src/activityDeny.ts` already set.

**Tech Stack:** Expo SDK 57, React Native 0.86, React 19.2, expo-router, zustand 5, FlashList v2, TypeScript 6 (strict), Jest 29 with jest-expo and @testing-library/react-native 14, Swift (ActivityKit, WidgetKit). No dependency is added.

**Spec:** `docs/reviews/2026-12-16-mobile-maintainability-review.md`. Finding ids below (A1, B5, P2, …) are that document's.

## Global Constraints

- All paths are under `apps/mobile/` unless they start with `docs/`, `crates/` or `Makefile`.
- **The gate**, run before every commit: `cd apps/mobile && npm run typecheck && npm run lint && npm test -- --ci`. From Task 2 on, also `npm run perf`.
- A task that touches `src/client/**`, `src/fleet/**` or `src/store/**` also runs `npm run contract` (24 tests). It needs `target/debug/octet` and `target/debug/octet-relay` newer than the last Rust change: build them with `scripts/rust-env.sh cargo build -p octet -p octet-relay`.
- CI also runs `npm run export:check` (both platforms bundle). Run it after any task that moves a file under `app/` or changes an import path there: Tasks 1, 13, 22, 24 and 27.
- Until Task 2 lands, `src/perf.test.ts` can fail its wall-clock budgets under the full run. Confirm with `npx jest src/perf.test.ts`; passing alone is a pass.
- No user-visible change, except the ones listed under "Deliberate behaviour changes". Wire frames, `src/protocol.ts` (generated), the hub and the saved settings format stay as they are.
- A unit that a task extracts takes its tests with it: the test file sits beside the unit, with the same name and case (`pairing.ts`, `pairing.test.ts`).
- Every `testID`, accessibility label and visible string stays byte-identical unless a task says otherwise.
- Settled, not to be reopened: the keychain's accessibility level, the Noise design, content-free pushes, one Mac driving the Island, the four-Mac limit, the Face ID rules, the terminal look and the 44 pt touch targets.
- Before deleting anything a task calls unused, run the search that task gives. A hit outside tests means it stays, and the task says so in its commit message.
- One branch per phase off `master` (`refactor/mobile-phase-N`). Master is fixed forward, never reverted or force-pushed.
- Commit messages follow the repository's style: `App: <what is true now, as a sentence>`, ending with the `Co-Authored-By` line of the model doing the work.
- Tasks 25 and 26 change Swift. Jest cannot prove them: each needs a simulator build (`npx expo prebuild --platform ios`, then an Xcode build for the iOS simulator) and the README's device-pass items for the Live Activity.

## Deliberate behaviour changes

Only these. Each is a fix the review found on the way.

| Task | Change |
| --- | --- |
| 4 | Byte counts of text with a lone surrogate become exact (review bug 4). |
| 5 | New session refuses a first prompt too big for one frame before it starts the session (bug 5). |
| 7 | The saved text size is read at launch, so the first transcript draws at it. |
| 12 | Every bottom sheet is modal to a screen reader and closes on its escape gesture. |
| 14 | A `hello` that cannot be written drops the link and reconnects, instead of throwing (bug 6). |
| 15 | An answer of the wrong kind rejects the request; its words are "Something went wrong. Try again." |
| 17 | A background Deny the Mac refuses is not sent again (bug 1). A pairing dropped at load whose key will not delete is retried at the next launch (bug 3). |
| 18 | A background hold is released when the app launches with the Live Activity switched off (bug 2). |

## Out of scope (reviewed and deferred, with reason)

- **Lazy handshake (P8) and the noble import (P9).** Both need a number from a phone first. Do P8 if Settings › Encryption speed shows a handshake mean above 15 ms on the slower phone; do P9 if a start-up trace shows module evaluation of `@noble/curves/ed25519.js` above 20 ms.
- **Raw session ids in frames (P10).** The commit already averages about 4 ms, and the change edits most store tests.
- **Per-event allocations alone (P11) and the Live Activity's lead (P12).** Inside the budget. P11's two cheapest items ride along in Task 16.
- **The Inbox's extra subscriptions (P6) and plain Markdown spans (P7).** One redraw per navigation, and a text node per span: real, small, and not worth a task until a profile says so.
- **A `WireFrame` type for unvalidated payloads (part of D2).** Task 15 adds the exhaustiveness check; the type ripples through the store for little more.
- **A route table and typed routes (part of D5).** Try `experiments.typedRoutes` first; that is a build decision of its own.
- **`KeyBar` taking a key list (part of A6).** Its 22 props are stable; Task 23 fixes the one that was not.
- **Splitting `OctetLiveModule.swift` (A7) and moving its logic under SwiftPM tests (part of F5).** After Task 26, on a Mac with Xcode, as its own plan.
- **The widget's approval-id match.** Still deferred: it needs a hub change. Task 25 leaves it a five-place edit.
- **The pre-keys migration, the non-monospace type styles, and Rename's Save on a device.** Owner decisions or device checks; see the review's "Not verified".
- **A CI cache for jest's transforms.** Saves about 19 s a run; needs a pinned `actions/cache` commit, which this plan cannot look up.
- **React Compiler, coverage as a gate, a dead-code tool.** Each is its own decision.

## Review Focus

1. Storage fails or a write is refused after the settings are cached → the cache keeps the last good value and the next read goes back to storage. Tests: Task 7, `a read that failed is tried again` and `a write that failed leaves the settings as they were`.
2. A Mac's link drops and comes back while Face ID is up for Allow all → nothing is answered. Test: Task 21, `a link that dropped during Face ID answers nothing`.
3. A reply finishes with more text than its last streamed chunk, or with a fence still open → its blocks equal a cold parse. Test: Task 8, `a finished reply's blocks are those of a cold parse, however it streamed`.
4. The hub answers a request with a frame of another kind, or answers after the timeout → rejected, or dropped; never handed on as the answer. Tests: Task 15, `an answer of the wrong kind is refused` and `a late answer is still dropped`.
5. Text with lone surrogates at the prompt and frame limits → the count is the encoder's. Test: Task 4, `counts what TextEncoder writes`.

## Phases

| Phase | Tasks | What ships |
| --- | --- | --- |
| 0. Guardrails | 1–3 | Test support fenced off, steady gates, shared builders |
| 1. Leaves and dead code | 4–6 | One copy of each helper and list; unused surface gone |
| 2. Hot paths | 7–10 | Settings in memory, one parse per reply, fewer redraws |
| 3. Shared UI | 11–13 | `themed`, `Sheet`, screen chrome, hooks out of `components/` |
| 4. Large units | 14–19 | `HubClient`, `Fleet`, `LiveActivity` and the store split |
| 5. Screens and components | 20–24 | State machines out of the screens |
| 6. Live Activity contract, names | 25–27 | One content-state shape, Swift checked, names and README |

Phases 0 and 1 come first. After them, phases 2 to 6 do not depend on each other, except that Task 20 builds on Task 9 and Task 24 on Task 12.

---

## Phase 0: Guardrails

### Task 1: Test support moves to `src/testing/` and is fenced off

Review: D7, C1 (test-only code among app source).

**Files:**
- Move: `src/client/fakes.ts` → `src/testing/fakes.ts`; `src/testKeys.ts` → `src/testing/keys.ts`; `src/screenRig.tsx` → `src/testing/screenRig.tsx`; `src/liveRig.ts` → `src/testing/liveRig.ts`; `src/textSizeRig.ts` → `src/testing/textSizeRig.ts`; `src/components/controlsRig.tsx` → `src/testing/controlsRig.tsx`
- Modify: every importer of those six (tests, the rigs, `contract/hub.contract.test.ts`)
- Create: `tsconfig.app.json`
- Modify: `eslint.config.js`, `package.json` (`typecheck`)

**Interfaces:**
- Produces: the folder `src/testing/`, which later tasks add to. Nothing under `app/`, `src/` (outside `src/testing/` and `*.test.*`) or `modules/` may import from it.

- [ ] **Step 1: Move the six files with `git mv` and fix every import**

Run: `npm run typecheck`
Expected: clean.

- [ ] **Step 2: Add the app-only type check**

`tsconfig.app.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "types": [] },
  "exclude": [
    "node_modules", "dist", "**/*.test.ts", "**/*.test.tsx", "**/*.timing.ts", "**/*.timing.tsx",
    "src/testing", "contract", "perf", "jest.setup.ts"
  ]
}
```

`package.json`: `"typecheck": "tsc --noEmit && tsc --noEmit -p tsconfig.app.json"`. `tsconfig.json` stays as it is, so the editor still types test files.

- [ ] **Step 3: Add the import fence to `eslint.config.js`**

```js
{
  files: ["app/**/*.{ts,tsx}", "src/**/*.{ts,tsx}", "modules/**/*.{ts,tsx}"],
  ignores: ["**/*.test.{ts,tsx}", "**/*.timing.{ts,tsx}", "src/testing/**"],
  rules: {
    "no-restricted-imports": ["error", { patterns: [{ group: ["**/testing", "**/testing/*"], message: "Test support is not part of the app." }] }],
  },
},
```

- [ ] **Step 4: Prove both fences fail when they should**

Create `src/probe.ts` holding `import { M } from "./testing/keys"; export const b = Buffer.from(M);`.
Run: `npm run typecheck` — Expected: FAIL, `Cannot find name 'Buffer'`.
Run: `npx expo lint src` — Expected: FAIL, `Test support is not part of the app.`
Delete `src/probe.ts`.

- [ ] **Step 5: Run the gate, then commit**

```bash
git add -A apps/mobile
git commit -m "App: test support lives in src/testing, which the app can neither import nor type-check against"
```

### Task 2: Gates that fail when they should, and only then

Review: F1, F2, F3, F7.

**Files:**
- Create: `jest.config.js`, `jest.shared.js`, `perf/jest.config.js`
- Create: `src/perf.timing.ts`, `src/perf.render.timing.tsx`, `src/markdown/blocks.timing.ts`, `src/markdown/parse.timing.ts`, `src/model/transcript.timing.ts`, `src/testing/timed.ts`
- Modify: `package.json` (scripts; the `jest` key goes), `contract/jest.config.js`, `Makefile:13`, `README.md` ("Local development" table, "Performance notes")
- Modify: `src/perf.test.ts`, `src/perf.render.test.tsx`, `src/markdown/blocks.test.ts`, `src/markdown/parse.test.ts`, `src/model/transcript.test.ts` (the timed assertions leave)

**Interfaces:**
- Produces: `npm run perf` (timed budgets, one at a time); `npm run coverage` (a report, not a gate); `require("./jest.shared").transformIgnorePatterns`; `timed(run: () => void, tries = 3): number` in `src/testing/timed.ts` (the best of `tries`, in milliseconds), moved from `src/markdown/parse.test.ts:7-15`.

- [ ] **Step 1: One source for the transform list**

`jest.shared.js` exports jest-expo's own `transformIgnorePatterns` with `|@noble` added to the first, exactly as `contract/jest.config.js:9-11` builds it today. `jest.config.js` holds what `package.json`'s `jest` key held, with that list and `collectCoverageFrom: ["app/**", "src/**", "modules/**", "!**/*.test.*", "!**/*.timing.*", "!src/testing/**", "!src/protocol.ts"]`. `contract/jest.config.js` requires the shared list.

Run: `npx jest --showConfig | grep -c "babel-preset"`
Expected: `1` or more (the preset's third pattern, which the hand copy lacked).

- [ ] **Step 2: The timed budgets get their own run**

`perf/jest.config.js`: as the main config, with `rootDir: ".."` and `testMatch: ["<rootDir>/src/**/*.timing.ts?(x)"]`. Scripts:

```json
"lint": "expo lint app src modules contract --max-warnings 0",
"perf": "jest --config perf/jest.config.js --runInBand",
"coverage": "jest --coverage --coverageReporters=text-summary"
```

Move every assertion on elapsed time, with its setup, into the `.timing` file beside it: `src/perf.test.ts:77,129,137,154,155`; `src/perf.render.test.tsx:159,170`; `src/markdown/blocks.test.ts:42`; `src/model/transcript.test.ts:163`; the timed cases of `src/markdown/parse.test.ts:178`. Assertions on counts, sizes and identity stay where they are. All of `src/perf.scale.test.tsx` stays.

- [ ] **Step 3: Verify the split**

Run: `npx jest --listTests | grep -c timing` — Expected: `0`.
Run: `npm run perf` — Expected: PASS, every budget.
Run: `grep -rn "performance.now" src --include='*.test.ts' --include='*.test.tsx' | grep -v perf.scale` — Expected: no assertion on a time among the hits.

- [ ] **Step 4: Wire it in**

`Makefile:13`: `cd apps/mobile && npm ci && npm run typecheck && npm run lint && npm test -- --ci && npm run perf`. README: add `npm run perf` and `npm run coverage` to the script table, and say under "Performance notes" that the timed budgets are held by `npm run perf` and the counts by `npm test`.

- [ ] **Step 5: Run the gate three times; no run may fail. Commit**

```bash
git commit -m "App: timed budgets run alone, lint warnings fail the check, and jest takes its transform list from the preset"
```

### Task 3: One set of test builders

Review: B8, F4 (sleeps and bench-sized tests), F6.

**Files:**
- Create: `src/testing/builders.ts`, `src/testing/replies.ts`, `src/testing/ui.ts`, `src/testing/async.ts`
- Modify: `src/testing/screenRig.tsx`, `jest.setup.ts`, and every test file that defines one of the helpers below
- Modify: `src/dev/cryptoBench.ts`, `src/dev/cryptoBench.test.ts`, `src/client/noise.test.ts:394`, `src/convoHeader.test.tsx`
- Create: `src/client/noise.timing.ts`

**Interfaces:**
- Produces, in `src/testing/builders.ts`: `info(id: string, extra?: Partial<SessionInfo>): SessionInfo` (moved from `screenRig.tsx:32`, same defaults), `TOKEN`, `gist(id: number, summary?: Partial<ApprovalInfo["summary"]>): ApprovalInfo` and `waiting(id: string, approval: ApprovalInfo, extra?: Partial<SessionInfo>): SessionInfo` (the form of `src/inboxScreen.test.tsx:44-52`), `journal(session: string, name?: string): { ev(event: object): object; subscribed(from?: "start"): object }`.
- In `src/testing/replies.ts`: `requests(socket: FakeSocket, type: string): Record<string, unknown>[]`, `lastReq(socket: FakeSocket, type: string): number`, `ack(socket: FakeSocket, type: string, message?: string): void`, `refuse(socket: FakeSocket, type: string, reason: string, code?: RefusalCode): void`.
- In `src/testing/ui.ts`: `flush(ms = 60): Promise<void>` (`act` around `jest.advanceTimersByTime`), `disabled(node): boolean`.
- In `src/testing/async.ts`: `settle(turns = 60): Promise<void>`.
- `RigOptions` in `screenRig.tsx` gains `faceId?: boolean` and `hear?: boolean` (default true), which is what the four hand-built rigs set.
- `runCryptoBench(o?: { handshakes?: number; totalBytes?: number })`, defaults 100 and `8 * 1024 * 1024`.

- [ ] **Step 1: Write the four modules, taking each helper from the copy in `src/testing/screenRig.tsx` or, where it has none, from `src/changesScreen.test.tsx`**

- [ ] **Step 2: Replace the copies**

Each file that defines `info`, `TOKEN`, `flush`, `settle`, `requests`, `lastReq`, `gist`, `waiting`, `ev` or `subscribed` imports it instead. Where a file's copy has other defaults (a `phase` of `"running"`, a workspace under `/work/`), pass them as `extra` at the call sites whose assertions read them. `src/inboxScreen.test.tsx:72-121`, `src/sessionScreen.test.tsx:67-97`, `src/approveLink.test.tsx:122-160` and `src/layout.test.tsx:66-104` call `mount` or `launch` from the rig. `src/components/permissionCard.test.tsx` and `src/convoHeader.test.tsx` take `approval`, `rig` and `disabled` from `src/testing/controlsRig.tsx`. That rig's own `settle(ms)` (it advances timers) becomes the shared `flush(ms)`, and its `flush()` becomes `flush(0)`, so each name means one thing everywhere.

- [ ] **Step 3: Verify no copy is left**

Run: `grep -rnE "^(export )?const (info|TOKEN|flush|settle|requests|lastReq|gist|waiting) = " src modules --include='*.test.ts' --include='*.test.tsx' | wc -l`
Expected: `0`.

- [ ] **Step 4: Arm the shared mock defaults once**

In `jest.setup.ts`'s `beforeEach` (`:92`), beside the notifications re-arm: `hasHardwareAsync` and `isEnrolledAsync` resolve true, `authenticateAsync` resolves `{ success: true }`. Remove those lines from the eight files that repeat them.

- [ ] **Step 5: Take the real sleeps and bench-sized work out of the main run**

`src/convoHeader.test.tsx`: `jest.useFakeTimers()` in `beforeEach`, and `flush(MENU_DISMISS_MS + 50)` in place of the two `setTimeout` waits (`:113`, `:285`), as `src/sessionScreen.test.tsx:120` does. `cryptoBench.test.ts` calls `runCryptoBench({ handshakes: 2, totalBytes: 131_072 })`. `noise.test.ts:394` runs 20 rounds; the 200-round run moves to `src/client/noise.timing.ts`.

Run: `npx jest src/convoHeader.test.tsx` — Expected: PASS in under 6 s (it took 9).

- [ ] **Step 6: Run the gate, then commit**

```bash
git commit -m "App: tests share one set of builders and wait on fake time"
```

---

## Phase 1: Leaves and dead code

### Task 4: One copy of each leaf helper

Review: B5, B6 (copy), D6 (`model/` importing `client/`), bug 4.

**Files:**
- Create: `src/util/utf8.ts`, `src/util/guards.ts`, `src/util/schedule.ts`, `src/util/settle.ts`, `src/words.ts`
- Test: `src/util/utf8.test.ts`, `src/util/settle.test.ts`
- Modify: `src/client/frames.ts`, `src/components/send.ts`, `src/activityModel.ts`, `src/model/text.ts`, `src/model/transcript.ts`, `src/markdown/blocks.ts`, `src/persist.ts`, `src/model/session.ts`, `src/store/rows.ts`, `src/client/answers.ts`, `src/client/HubClient.ts`, `src/coalesce.ts`, `src/store/feed.ts`, `src/fleet/fleet.ts`, `src/fleet/macLink.ts`, `src/activity.ts`, `src/sendVia.ts`, `app/recent.tsx`, `app/changes.tsx`

**Interfaces:**
- Produces:
  - `utf8Length(text: string): number` — the bytes `TextEncoder` would write; a lone surrogate counts 3.
  - `isObj(x: unknown): x is Record<string, unknown>` — an object, not null, not an array.
  - `type Schedule = (fn: () => void, ms: number) => () => void` and `timeoutSchedule: Schedule`.
  - `settleOnce<T>(schedule: Schedule, ms: number, onTimeout: T, arm: (finish: (value: T) => void) => () => void): Promise<T>` — resolves with the first value given to `finish`, or `onTimeout` after `ms`; calls the function `arm` returned exactly once, also when `finish` ran inside `arm`.
  - In `src/words.ts`: `UNREACHABLE = "Can't reach your Mac"`, `NO_ANSWER = "The Mac did not answer in time"`, `WRONG = "Something went wrong. Try again."`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/util/utf8.test.ts
it("counts what TextEncoder writes", () => {
  for (const text of ["", "a", "é", "中", "😀", "\ud800", "\udc00", "\ud800中", "a\ud83d", "😀\ud800"]) {
    expect([text, utf8Length(text)]).toEqual([text, new TextEncoder().encode(text).length]);
  }
});

// src/util/settle.test.ts
it("resolves with the first value and disarms once", async () => {
  const clock = new FakeClock();
  const off = jest.fn();
  let finish: (v: string) => void = () => undefined;
  const done = settleOnce(clock.schedule, 1_000, "late", (f) => ((finish = f), off));
  finish("first");
  finish("second");
  clock.advance(1_000);
  await expect(done).resolves.toBe("first");
  expect(off).toHaveBeenCalledTimes(1);
  expect(clock.pending).toBe(0);
});
it("resolves with the fallback at the timeout", async () => {
  const clock = new FakeClock();
  const off = jest.fn();
  const done = settleOnce(clock.schedule, 1_000, "late", () => off);
  clock.advance(1_000);
  await expect(done).resolves.toBe("late");
  expect(off).toHaveBeenCalledTimes(1);
});
it("a finish inside arm still disarms", async () => {
  const off = jest.fn();
  await expect(settleOnce(new FakeClock().schedule, 1_000, 0, (f) => (f(7), off))).resolves.toBe(7);
  expect(off).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/util`
Expected: FAIL, modules not found.

- [ ] **Step 3: Write the four modules and `src/words.ts`**

- [ ] **Step 4: Replace the copies**

- The three counters (`frames.ts:15`, `send.ts:57`, `activityModel.ts:150`) go; every user imports `src/util/utf8`. After this, nothing under `src/model/` or `src/markdown/` imports from `src/client/`.
- The five `isObj` that refuse arrays import the shared one. The one in `src/model/transcript.ts:103` admits arrays on purpose: rename it `isObjectLike` and leave it.
- The five timer defaults (`HubClient.ts:142`, `coalesce.ts:42`, `store/feed.ts:27`, `fleet/fleet.ts:149-152`, `activity.ts:167-170`) become `timeoutSchedule`, and each spelled-out type becomes `Schedule`.
- `Fleet.approveKey` (`fleet.ts:659-675`), `Fleet.sendInBackground` (`:686-728`) and `MacLink.whenReady` (`macLink.ts:164-179`) use `settleOnce`.
- Every literal of the three strings imports from `src/words.ts`; `sendVia.ts` and `macLink.ts` re-export `UNREACHABLE` from there.

- [ ] **Step 5: Verify**

Run: `grep -rn "clearTimeout(id)" src app modules | grep -v test | wc -l` — Expected: `1`.
Run: `grep -rn "from \"\.\./client" src/model src/markdown | grep -v test | wc -l` — Expected: `0`.
Run: `npx jest src/util` — Expected: PASS.

- [ ] **Step 6: Run the gate and `npm run contract`, then commit**

```bash
git commit -m "App: one UTF-8 counter, one timer default and one settle-once, and a lone surrogate is counted as it is sent"
```

### Task 5: Closed sets and the prompt's limits in one place

Review: B6, bug 5.

**Files:**
- Modify: `src/model/enums.ts`, `src/recent.ts`, `app/new.tsx`, `src/components/PromptLine.tsx`, `src/components/ModelModeMenu.tsx`, `src/model/session.ts`, `src/client/cursors.ts`, `src/model/text.ts`, `src/inbox.ts`, `src/components/send.ts`
- Create: `src/prompt.ts`
- Test: `src/prompt.test.ts`, `src/recent.test.ts`

**Interfaces:**
- Produces, in `src/model/enums.ts`:
  - `STARTABLE_ENGINES: readonly Engine[] = ["claude", "codex", "opencode", "antigravity"]` (the order New session cycles in today), with a compile-time check in the style of `Missing` that it names every `Engine` but `"demo"`.
  - `PLAIN_MODES: readonly Mode[] = ["ask", "accept-edits", "auto"]`.
- In `src/model/text.ts`: `isHubClipped(text: string): boolean` (ends with `…`) and `isMoreFiles(text: string): boolean` (`/^\+\d+ more$/`).
- `MAX_JOURNALS` is exported only from `src/model/session.ts`.
- In `src/prompt.ts`: `PROMPT_LIMIT`, `TOO_LONG`, `SLASH_NOTE`, `APPROVAL_DEMO`, `isSlash` (moved from `src/components/send.ts`, which re-exports them until Task 13), and `tooLong(text: string, kind: "prompt" | "steer", session: string): boolean` — more than `PROMPT_LIMIT` bytes, or a frame the hub would not take (`fitsFrame`).

- [ ] **Step 1: Write the failing tests**

```ts
// src/prompt.test.ts
it("refuses a prompt that fits in bytes but not in a frame", () => {
  const text = "\u0001".repeat(20_000); // 20,000 bytes, 120,000 once JSON-escaped
  expect(utf8Length(text)).toBeLessThan(PROMPT_LIMIT);
  expect(tooLong(text, "prompt", "s")).toBe(true);
  expect(tooLong("hello", "prompt", "s")).toBe(false);
});

// src/recent.test.ts
it("keeps a recent session of every engine the app knows", () => {
  for (const engine of ENGINES) expect(recentItems({ type: "recent", req: 1, sessions: [recent({ engine })] })).toHaveLength(1);
});
```

Build `recent({ engine })` with the file's existing builder.

- [ ] **Step 2: Run them**

Run: `npx jest src/prompt.test.ts src/recent.test.ts`
Expected: FAIL, `src/prompt` not found.

- [ ] **Step 3: Implement**

`recent.ts:7` goes; `isItem` uses `member(ENGINES, r.engine) !== null`. `app/new.tsx:28` uses `STARTABLE_ENGINES`, `:31` uses `[null, ...PLAIN_MODES]`, and its `refusal` (`:34-39`) uses `tooLong(text, "prompt", "x".repeat(128))` (128 is the longest session id, `src/macs.ts:88`). `PromptLine.tsx:51` and `ModelModeMenu.tsx:33` use `PLAIN_MODES`; `PromptLine.tsx:361` uses `tooLong`. `inbox.ts:59-61` and `model/session.ts:146-152` use the two predicates.

- [ ] **Step 4: Run the tests and the gate, then commit**

Add to `src/newScreen.test.tsx`: `it("refuses a first prompt too big for one frame, and starts nothing")`, asserting the `TOO_LONG` text shows and no `start` request was sent.

```bash
git commit -m "App: the engine and mode lists and the prompt's limits each have one home, and New refuses a prompt no frame can carry"
```

### Task 6: Remove what nothing uses

Review: C1, C2, C3, bug 7.

**Files:**
- Modify: `src/client/HubClient.ts`, `src/client/cursors.ts`, `src/client/backoff.ts`, `src/client/secureSocket.ts`, `src/client/answers.ts`, `src/fleet/fleet.ts`, `src/fleet/macLink.ts`, `src/fleet/keychain.ts`, `src/store/core.ts`, `src/store/hooks.ts`, `src/store.ts`, `src/macs.ts`, `src/model/transcript.ts`, `src/ui/Card.tsx`, `src/ui/Chip.tsx`, `app/index.tsx`, `app/changes.tsx`, `app/usage.tsx`, `app/settings.tsx`, `app/session/[id].tsx`, `contract/hub.contract.test.ts`, and the tests that pin what goes

- [ ] **Step 1: For each name, search; delete only on no hit outside tests and `src/testing/`**

Run for each: `grep -rnw "<name>" app src modules contract | grep -v "\.test\." | grep -v "src/testing/"`

| Name | Where | What goes |
| --- | --- | --- |
| `onCursor`, `dirty` | `HubClient.ts:103,211,249,458,483,707,717,837,849-855` | The option, the set and the loop in `flush()`. `cursorsNow()` stays. |
| `hubKey` | `HubClient.ts:88,206,262`; `fleet.ts:279-287` | The option and the field. The socket factory already holds the key. |
| `garbageFrames`, `duplicateEvents`, `Cursors.size` | `HubClient.ts:300-307`, `cursors.ts:74` | The getters, with the counters behind them. |
| `QUIET_MS`, `STABLE_MS`, `BATCH_INTERVAL_MS`, `SUBSCRIBE_RETRIES`, `SUBSCRIBE_RETRY_MS`, `COMMIT_WORDS_CHARS`, `BACKOFF_START_MS`, `BACKOFF_MAX_MS`, `BROKEN`, `MAX_PATH_CHARS` | `src/client/` | The `export` keyword only. |
| `useSession`, `useFrontApproval` | `store/hooks.ts:49,94-95`, `store.ts` | The hooks. |
| `applyBatch` | `store/core.ts:41,278-280` | The method; `src/testing/keys.ts` calls `applyBatches([{ mac, frames }])[0] ?? []`. |
| `bestHub`, `RANK`, the no-argument form of `useHub` | `store/core.ts:144-158`, `store/hooks.ts:116-117` | `useHub(mac: string)`. Every caller passes one. |
| `turnOffNotifications` | `fleet.ts:550-553` | The method. |
| `MacLink.keys`, `KeyStore.load` | `macLink.ts:75`, `keychain.ts:27,45` | The field, the constructor argument (`fleet.ts:237,522`) and the method. |
| `linksOf`, `callIndexSize` | `macs.ts:134-139`, `transcript.ts:67-69` | The functions. |
| `tone`, `fill` on `Card`; `disabled` on `Chip` | `src/ui/` | The props, and the `ui.test.tsx` cases for them. |

- [ ] **Step 2: Route files export only their component**

The eleven constants no one imports (`LIVE_PULL_MS`; `NOT_A_REPOSITORY`, `LOADING`, `NO_CHANGES`, `DIFFS_AT_ONCE`, `BUSY_RETRIES`, `BUSY_RETRY_MS`; `NO_USAGE`, `NOT_LISTED`, `NO_JOURNAL`; `MACS_FULL`) lose `export`. The three a test imports move: `ASK_AGAIN` and `LOADING_DIFF` to `src/changes.ts`, `WAITING` to `src/session.ts`. `MACS_FULL` becomes `` `${MAX_MACS} Macs is the most` ``.

Run: `grep -n "^export const\|^export function [a-z]" app/*.tsx "app/session/[id].tsx" | wc -l`
Expected: `0`.

- [ ] **Step 3: Rewrite the tests that pinned what went**

The cursor tests (`HubClient.test.ts:823-836`, `:1167`) assert on `client.cursorsNow()`. Tests of a deleted hook or getter go with it.

- [ ] **Step 4: Run the gate and `npm run contract`, then commit**

```bash
git commit -m "App: options, hooks and exports nothing used are gone"
```

---

## Phase 2: Hot paths

### Task 7: The settings are read from storage once

Review: D3, P1.

**Files:**
- Modify: `src/persist.ts`, `src/textSize.ts`, `app/_layout.tsx`, `app/settings.tsx`, `app/session/[id].tsx:109`, `jest.setup.ts`
- Create: `src/useSettings.ts`
- Test: `src/persist.test.ts`

**Interfaces:**
- Produces, in `src/persist.ts`:
  - `settingsNow(): Settings | null` — as last read or written; null before the first read.
  - `subscribeSettings(fn: () => void): () => void` — told after each successful write.
  - `forgetSettings(): void` — storage was changed underneath (tests): the next read goes to storage.
- `readSettings`, `loadSettings`, `saveSettings` and `updateSettings` keep their signatures. A read returns the cached settings when there are some; reads under way share one storage read; a read that failed caches nothing. A write starts from the cached settings, and on success caches what it wrote with `beforeKeys: false`; on failure the cache is as it was.
- In `src/useSettings.ts`: `useSettings(): Settings | null` (`useSyncExternalStore` over the two functions above).

- [ ] **Step 1: Write the failing tests**

```ts
it("reads storage once, however often the settings are read", async () => {
  const getItem = jest.spyOn(AsyncStorage, "getItem");
  await loadSettings();
  await Promise.all([loadSettings(), readSettings()]);
  await saveSettings({ faceId: false });
  expect((await loadSettings()).faceId).toBe(false);
  expect(getItem).toHaveBeenCalledTimes(1);
});
it("a read that failed is tried again", async () => {
  jest.spyOn(AsyncStorage, "getItem").mockRejectedValueOnce(new Error("locked"));
  expect(await readSettings()).toEqual({ ok: false });
  expect(settingsNow()).toBeNull();
  expect((await readSettings()).ok).toBe(true);
});
it("a write that failed leaves the settings as they were", async () => {
  await loadSettings();
  jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("full"));
  expect(await saveSettings({ faceId: false })).toBe(false);
  expect(settingsNow()?.faceId).toBe(true);
});
it("tells its subscribers once per write that went through", async () => {
  const told = jest.fn();
  subscribeSettings(told);
  await saveSettings({ textSize: 14 });
  expect(told).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/persist.test.ts`
Expected: FAIL (`settingsNow` is not exported; `getItem` called 4 times).

- [ ] **Step 3: Implement the cache in `src/persist.ts`; call `forgetSettings()` in `jest.setup.ts`'s `beforeEach`**

A test that writes `SETTINGS_KEY` straight to `AsyncStorage` after the app has read calls `forgetSettings()` after its write.

- [ ] **Step 4: Use it**

`app/settings.tsx`: `const saved = useSettings()` replaces the local copy and its three patches (`:57-63`, `:79`, `:106-107`, `:130`); an effect calls `loadSettings()` once when `saved` is null. `app/_layout.tsx`: `void loadTextSize()` beside `hub.init()` (`:78`); `app/session/[id].tsx:109` goes.

- [ ] **Step 5: Add the screen-level proof**

In `src/sessionScreen.test.tsx`: `it("draws the first transcript at the saved size")` — save `textSize: 14`, launch on a session with one reply, and assert the reply's text style has `fontSize: 14` on first draw.

- [ ] **Step 6: Run the gate and `npm run contract`, then commit**

```bash
git commit -m "App: the settings are read from storage once and held; the first transcript draws at the saved size"
```

### Task 8: A finished reply keeps the blocks its stream parsed

Review: P2.

**Files:**
- Modify: `src/markdown/blocks.ts`, `src/markdown/Markdown.tsx:127-139`
- Test: `src/markdown/blocks.test.ts`, `src/markdown/Markdown.test.tsx`

**Interfaces:**
- `Shown.parts` becomes required: `parts: [Block[], Block[]]`. A cold parse gives `[blocks, NONE]`, where `NONE` is one shared empty array.
- `doneBlocks(text)`, on a cache miss, takes the longest kept stream whose `headText` begins `text`, parses only the text after it, builds the result with `shownOf(headBlocks, tail, kept)`, drops that stream and caches the result. With no such stream it parses the whole text, as today.
- `Markdown` always renders the two `<Blocks>`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/markdown/blocks.test.ts
it("a finished reply's blocks are those of a cold parse, however it streamed", () => {
  for (const text of CORPUS) {
    for (const cut of [0, 1, Math.floor(text.length / 2), text.length]) {
      clearParsed();
      streamBlocks(text.slice(0, cut));
      const done = doneBlocks(text);
      expect([text, cut, done.blocks]).toEqual([text, cut, parse(text).slice(-MAX_BLOCKS)]);
      expect(done.parts[0].concat(done.parts[1])).toEqual(done.blocks);
    }
  }
});
it("a finished reply keeps the head its stream drew", () => {
  clearParsed();
  const text = "one\n\ntwo\n\nthree";
  const streamed = streamBlocks(text);
  const done = doneBlocks(text);
  expect(done.parts[0]).toBe(streamed.parts?.[0]);
  expect(done.blocks[0]).toBe(streamed.blocks[0]);
});
```

```tsx
// src/markdown/Markdown.test.tsx
it("finishing a reply draws none of its earlier blocks again", async () => {
  clearParsed();
  const draws = jest.fn();
  const text = "one\n\ntwo\n\nthree";
  const view = await render(<Profiler id="m" onRender={draws}><Markdown text={text} streaming /></Profiler>);
  const first = screen.getByText("one");
  draws.mockClear();
  await view.rerender(<Profiler id="m" onRender={draws}><Markdown text={text} streaming={false} /></Profiler>);
  expect(screen.getByText("one")).toBe(first); // the same node: not mounted again
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/markdown`
Expected: FAIL (`done.parts` is undefined; the node is a new one).

- [ ] **Step 3: Implement in `blocks.ts` and `Markdown.tsx`**

- [ ] **Step 4: Run the markdown tests, `npx jest src/perf.render.test.tsx`, `npm run perf` and the gate; commit**

```bash
git commit -m "App: a reply that finishes keeps the blocks it streamed, parsed and drawn once"
```

### Task 9: A diff's rows are built when the diff arrives

Review: P3.

**Files:**
- Modify: `src/changes.ts`, `app/changes.tsx:63-66,221-230,388-407`
- Test: `src/changes.test.ts`, `src/changesScreen.test.tsx`

**Interfaces:**
- Produces, in `src/changes.ts`: `type ChangeRow` (the screen's `Item` union, moved) and `diffRows(raw: string, lines: DiffLine[]): ChangeRow[]` — one `{ kind: "line", key: rowKey(raw, n), line }` per line, in order.
- The `ready` variant of the screen's `Diff` gains `rows: ChangeRow[]`, set once where the diff's answer is taken (`changes.tsx:228-229`). The list's memo pushes `...diff.rows`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/changes.test.ts
it("keys each line of a diff by its file and place", () => {
  const { lines } = diffLines("@@ -1 +1 @@\n+x\n");
  expect(diffRows("a", lines).map((r) => r.key)).toEqual(lines.map((_, n) => rowKey("a", n)));
});

// src/changesScreen.test.tsx, under "the list's keys"; import * as changesWords from "./changes"
it("opening another file keys no line of an open diff again", async () => {
  const rig = await open();
  await answer(rig, [file("a"), file("b")]);
  await tap("a");
  await answerDiff(rig, "@@ -1 +1 @@\n+x\n+y\n");
  const keys = jest.spyOn(changesWords, "rowKey");
  await tap("b");
  expect(keys.mock.calls.filter((call) => typeof call[1] === "number")).toHaveLength(0);
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/changes.test.ts src/changesScreen.test.tsx -t "keys"`
Expected: FAIL (`diffRows` is not exported; two line keys made).

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the gate, then commit**

```bash
git commit -m "App: a diff's rows are made once, when it arrives, not at every tap"
```

### Task 10: The key bar and the closed drawer stop drawing for nothing

Review: P4, P5.

**Files:**
- Modify: `src/components/PromptLine.tsx:349-378`, `src/components/Drawer.tsx:187-389`
- Test: `src/perf.render.test.tsx`, `src/drawer.test.tsx`

**Interfaces:**
- `submit` reads the text from the `shown` ref (`PromptLine.tsx:315-318`) and no longer lists `text` among its dependencies.
- `Drawer()` reads only `useDrawerOpen()` and its own `mounted` state. While `mounted` it renders `DrawerPanel(p: { open: boolean; onGone: () => void })` (same file), which holds every other hook `Drawer` called, the slide included, and calls `onGone` when the slide out has finished.

- [ ] **Step 1: Write the failing tests**

```tsx
// src/perf.render.test.tsx, in "render budgets", after the conversation is rendered
it("typing a second character draws the key bar 0 times", async () => {
  applyM(store, [
    { v: 1, type: "sessions", sessions: [info("c")] },
    { v: 1, type: "subscribed", session: "c", from: "start", journals: ["j1"] },
  ] as BatchItem[]);
  await render(<Conversation session="c" />);
  await act(async () => fireEvent.changeText(screen.getByLabelText("Message"), "a"));
  mockDraws.keys = 0;
  await act(async () => fireEvent.changeText(screen.getByLabelText("Message"), "ab"));
  expect(mockDraws.keys).toBe(0);
});

// src/drawer.test.tsx; import * as drawerState from "./drawer"
it("a closed drawer draws nothing when the sessions change", async () => {
  const rig = await launch("/settings", ROUTES, [info("a")]);   // a route that reads no drawer state
  const reads = jest.spyOn(drawerState, "useDrawerOpen");       // read once per draw of Drawer and of DrawerHost
  await hear(rig, [info("a"), info("b")]);
  expect(reads).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/perf.render.test.tsx src/drawer.test.tsx -t "draws"`
Expected: FAIL (the key bar drew once; `useDrawerOpen` was read, because `Drawer` drew again for the new list).

- [ ] **Step 3: Implement both**

- [ ] **Step 4: Run the gate, then commit**

```bash
git commit -m "App: typing no longer redraws the key bar, and a closed drawer follows nothing"
```

---

## Phase 3: Shared UI

### Task 11: `themed()` replaces the per-file theme tables

Review: B4.

**Files:**
- Modify: `src/theme.ts`, and the 13 files with `const DARK = makeStyles(dark)` (find them with `grep -rln "= makeStyles(dark)" app src`), plus `app/changes.tsx:426-472` and `app/usage.tsx:138-171,247-314`
- Test: `src/theme.test.ts`

**Interfaces:**
- Produces, in `src/theme.ts`:
  - `themed<S>(make: (theme: Theme) => S): () => S` — calls `make` for `dark` and `light` when the module loads; the hook it returns hands back the table for `useTheme()`.
  - `layout = { side: 20 } as const` and `dim = { off: 0.4 } as const`.

- [ ] **Step 1: Write the failing test**

```tsx
it("themed makes each theme's styles once and hands back the same table", () => {
  const make = jest.fn((t: Theme) => ({ color: t.fg }));
  const useStyles = themed(make);
  expect(make).toHaveBeenCalledTimes(2);
  const { result, rerender } = renderHook(() => useStyles());
  const first = result.current;
  rerender({});
  expect(result.current).toBe(first);
  expect(make).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run it**

Run: `npx jest src/theme.test.ts`
Expected: FAIL, `themed` is not exported.

- [ ] **Step 3: Implement `themed`, then convert each file**

`const useStyles = themed(makeStyles)` at module scope; `const s = useStyles()` in the component. The "looks per theme" tables (`PromptLine.tsx:104-108`, `KeyBar.tsx:35-46`, `SlashMenu.tsx:67-80`, `Drawer.tsx:125-129`) move into their `make`. `changes.tsx` and `usage.tsx` lose their `useMemo` sheets; Usage's children call `useStyles()` and lose their four style props. `paddingHorizontal: 20` becomes `layout.side` and `opacity: 0.4` becomes `dim.off` wherever they appear; `FileRow.tsx:9`'s `SIDE` goes.

- [ ] **Step 4: Verify**

Run: `grep -rn "theme === light ?" app src | grep -v "\.test\." | grep -v "src/theme.ts\|src/sizedStyles.ts" | wc -l`
Expected: `0`.

- [ ] **Step 5: Run the gate, then commit**

```bash
git commit -m "App: each file's styles come from one themed() table per theme"
```

### Task 12: Sheets and screen chrome are components

Review: B2, B3.

**Files:**
- Create: `src/ui/Sheet.tsx`, `src/ui/ScreenHeader.tsx`, `src/ui/StatusLine.tsx`, `src/ui/Strip.tsx`
- Modify: `src/ui/Button.tsx`, `src/ui/index.ts`, `src/theme.ts`, `src/navigation.ts`, `src/components/CommandSheet.tsx`, `src/components/CommitSheet.tsx`, `src/components/ConvoHeader.tsx:232-279`, `src/components/HubBanner.tsx`, `src/components/DevBuildBanner.tsx`, `src/components/Drawer.tsx:34`, `src/components/ModelModeMenu.tsx:36`, `app/changes.tsx`, `app/usage.tsx`, `app/new.tsx`, `app/recent.tsx`, `app/settings.tsx`, `app/pair.tsx`, `app/index.tsx`, `app/session/[id].tsx`
- Test: `src/ui/ui.test.tsx`, `src/keyRoute.test.tsx`

**Interfaces:**
- Produces:
  - `Sheet(p: { testID: string; bodyTestID: string; onClose: () => void; keyboard?: boolean; children: ReactNode })` — the `Modal` (`transparent`, `animationType="slide"`, `onRequestClose`), the scrim (its press target has the test id `${testID}-scrim`, as today), and a body with `accessibilityViewIsModal` and `onAccessibilityEscape={onClose}`; with `keyboard`, a `KeyboardAvoidingView`.
  - `scrim = { backgroundColor: dark.bg, opacity: 0.5 } as const` in `src/theme.ts`, used by `Sheet` and the model menu. The drawer keeps its own animated opacity and takes only the colour.
  - `ScreenHeader(p: { title: string; sub?: string; left: "back" | "menu"; onLeft: () => void; right?: ReactNode })`.
  - `StatusLine(p: { text: string; tone?: "muted" | "amber"; action?: { label: string; onPress: () => void } })` — a polite live region.
  - `Strip(p: { tone: "amber" | "muted"; children: ReactNode })`.
  - `Button` gains `variant="outline"`, matching the nine-line style at `app/changes.tsx:441-451`.
  - `useGoBack(): () => void` in `src/navigation.ts` — back when the router can, else `router.replace("/")`.

- [ ] **Step 1: Write the failing tests**

```tsx
// src/ui/ui.test.tsx
it("a sheet is modal to a screen reader and closes on its escape", async () => {
  const onClose = jest.fn();
  await render(<Sheet testID="s" bodyTestID="s-body" onClose={onClose}><Text>hi</Text></Sheet>);
  const body = screen.getByTestId("s-body");
  expect(body.props.accessibilityViewIsModal).toBe(true);
  act(() => body.props.onAccessibilityEscape());
  expect(onClose).toHaveBeenCalledTimes(1);
});

// src/keyRoute.test.tsx, with a router mock of { canGoBack, back, replace }
it("goes back when there is a screen behind, else to the Inbox", () => {
  canGoBack.mockReturnValueOnce(true);
  renderHook(() => useGoBack()).result.current();
  expect(back).toHaveBeenCalledTimes(1);
  canGoBack.mockReturnValueOnce(false);
  renderHook(() => useGoBack()).result.current();
  expect(replace).toHaveBeenCalledWith("/");
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/ui src/keyRoute.test.tsx`
Expected: FAIL, `Sheet` and `useGoBack` are not exported.

- [ ] **Step 3: Write the components, then use them**

The five sheets (`command-sheet`, `fresh-confirm`, `commit-sheet`, `pr-sheet`, `info`) render `Sheet`, keeping their three test ids each (`fresh-confirm`'s body stays `fresh-confirm-sheet`). The five back handlers call `useGoBack()`. The header bars of Changes, Usage, New, Inbox and Settings render `ScreenHeader`; the nine live-region lines render `StatusLine`; the three "Try again" buttons render `Button variant="outline"`; `HubBanner`, `DevBuildBanner` and the Conversation's `Notice` render `Strip`.

- [ ] **Step 4: Verify**

Run: `grep -rn "<Modal" app src | grep -v "\.test\." | grep -v "src/ui/Sheet.tsx\|ModelModeMenu" | wc -l` — Expected: `0`.
Run: `grep -rn "canGoBack" app | wc -l` — Expected: `0`.

- [ ] **Step 5: Run the gate, then commit**

```bash
git commit -m "App: sheets, headers, status lines and back are one component each, and every sheet is modal to a screen reader"
```

### Task 13: Hooks and logic leave `components/`; the session screens share their lifecycle

Review: B1, B5 (single-flight, latest ref, announce), D6.

**Files:**
- Create: `src/hooks/useAlive.ts`, `src/hooks/useAction.ts`, `src/hooks/useLatest.ts`, `src/hooks/useSingleFlight.ts`, `src/hooks/useAnnounce.ts`, `src/hooks/useFollow.ts` (from `src/components/follow.ts`), `src/send.ts`, `src/permission.ts`, `src/sessionScreen.ts`
- Move: `src/components/fullAccess.ts` → `src/fullAccess.ts`; `src/components/deskCommand.ts` → `src/deskCommand.ts`; `src/components/unpair.ts` → `src/unpair.ts`
- Delete: `src/components/send.ts`, `src/sendVia.ts`
- Modify: the 20 importers of `components/send`, `app/usage.tsx`, `app/changes.tsx`, `app/session/[id].tsx`, `app/settings.tsx`, `app/pair.tsx`, `app/index.tsx`, `src/components/PermissionCard.tsx`, `src/components/HubBanner.tsx`, `src/ui/Toast.tsx`
- Test: `src/hooks/useSingleFlight.test.tsx`

**Interfaces:**
- Produces:
  - `src/send.ts`: `Send`, `sendVia`, `sendTo`, `useSend`, `useSendTo`, `failure`, `Failure`, `LOST`, `CHOOSE_MAC` (what `components/send.ts` and `sendVia.ts` held of transport).
  - `useLatest<T>(value: T): { readonly current: T }` — a ref set in a layout effect.
  - `useSingleFlight<A extends unknown[]>(run: (...args: A) => Promise<void>): { busy: boolean; go: (...args: A) => void }` — a `go` while one is out does nothing; `busy` is not set after unmount.
  - `useAnnounce(text: string | null): void` — from `HubBanner.tsx:24-28`.
  - `src/permission.ts`: `usePermission` and `Permission`, from `PermissionCard.tsx:22-83`.
  - `src/sessionScreen.ts`:
    - `useSessionKey(): { id: string; macId: string | null }` — the route's `id` as a string (else `""`) and its Mac.
    - `useWatchSession(id: string, o?: { listedOnly?: boolean; releaseOnLeave?: () => boolean }): void` — the focus effect of `app/session/[id].tsx:85-101`. With `listedOnly`, it also skips a session that ended or is not listed (`app/usage.tsx:86-87`).
    - `useLastWorkspace(id: string, routed?: string): string | undefined`.
    - `usePushOnce(): (href: Href) => boolean` — pushes once per time in front; true if it pushed.

- [ ] **Step 1: Write the failing test**

```tsx
it("runs one at a time, and says while it is out", async () => {
  let finish: () => void = () => undefined;
  const run = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const { result } = renderHook(() => useSingleFlight(run));
  act(() => result.current.go());
  act(() => result.current.go());
  expect(run).toHaveBeenCalledTimes(1);
  expect(result.current.busy).toBe(true);
  await act(async () => finish());
  expect(result.current.busy).toBe(false);
});
```

- [ ] **Step 2: Run it**

Run: `npx jest src/hooks`
Expected: FAIL, module not found.

- [ ] **Step 3: Create the modules, move the files, repoint every import**

- [ ] **Step 4: Use the new hooks**

The seven hand-written guards become `useSingleFlight`: `app/settings.tsx:67-83,98-112,124-134,268-277`, `app/pair.tsx:85-116,349-361`, `app/index.tsx:152-187`. The eight latest-value refs become `useLatest`. Usage and Changes call `useWatchSession(id, { listedOnly: true })`; the Conversation calls `useWatchSession(id, { releaseOnLeave: () => !toOwn.current })`. All three use `useSessionKey` and `useLastWorkspace`.

- [ ] **Step 5: Verify**

Run: `ls src/components/*.ts 2>/dev/null | wc -l` — Expected: `0`.
Run: `grep -rn "watch(octetStore" app | wc -l` — Expected: `0`.
Run: `grep -rn "components/" src/start.ts src/approvals.ts | wc -l` — Expected: `0`.

- [ ] **Step 6: Run the gate, then commit**

```bash
git commit -m "App: hooks and logic have left components/, and the three session screens share one lifecycle"
```

---

## Phase 4: Large units

### Task 14: Pairing leaves `HubClient`

Review: A1 (first cut), bug 6.

**Files:**
- Create: `src/client/types.ts`, `src/client/pairing.ts`
- Test: `src/client/pairing.test.ts` (the "pairing" block of `src/client/HubClient.test.ts` moves here), `src/client/HubClient.test.ts`
- Modify: `src/client/HubClient.ts:19-80,318-377,519-531`, `src/testing/fakes.ts`

**Interfaces:**
- Produces:
  - `src/client/types.ts`: `HubState`, `Socket`, `SocketFactory`, `ReplayedMark`, `BatchItem`, `Ack`, `Refusal`, `RequestBody`. `HubClient.ts` re-exports them all, so no importer changes.
  - `src/client/pairing.ts`:
    ```ts
    export interface PairAttempt { done: Promise<{ device: string; name: string }>; abort(): void }
    export function pairOver(socket: Socket, schedule: Schedule, req: number,
      cmd: { secret: string; name: string; platform: string }, onCode: (code: string) => void): PairAttempt
    ```
  - `HubClient.pair` keeps its signature and delegates: it makes the socket and the `req`, and aborts the attempt from `stop()`.
  - `FakeSocket.failSend: boolean` — when true, `send` throws.

- [ ] **Step 1: Write the failing tests**

```ts
// src/client/HubClient.test.ts, in "reconnecting"
it("a hello that cannot be written drops the link and tries again", () => {
  const r = rig();
  r.client.start();
  r.sockets.last.failSend = true;
  expect(() => r.sockets.last.open()).not.toThrow();
  expect(r.client.state).toBe("offline");
  r.clock.advance(60_000);
  expect(r.sockets.all).toHaveLength(2);
});
```

Move the "pairing" block to `pairing.test.ts` and drive `pairOver(new FakeSocket(url), clock.schedule, 1, cmd, onCode)` in place of `client.pair(...)`. Keep one test in `HubClient.test.ts` that `client.pair` resolves on `paired`.

- [ ] **Step 2: Run them**

Run: `npx jest src/client/pairing.test.ts src/client/HubClient.test.ts`
Expected: FAIL (`pairOver` not found; `open()` throws).

- [ ] **Step 3: Implement**

The `hello` send (`HubClient.ts:523-530`) goes inside a `try`; on a throw, `this.lost()`.

- [ ] **Step 4: Run the gate and `npm run contract`, then commit**

```bash
git commit -m "App: pairing is its own unit, and a hello that cannot be written reconnects"
```

### Task 15: A request's answer has the type its command implies

Review: D1, D2.

**Files:**
- Create: `src/client/requests.ts`
- Modify: `src/client/types.ts`, `src/client/HubClient.ts:421-449,674-700`, `src/client/frames.ts:48-93`, `src/send.ts`, `app/changes.tsx:98-99,224-227,289-292`, `src/recent.ts:21-24`, `src/deskCommand.ts:20`, `src/client/answers.ts`
- Test: `src/client/HubClient.test.ts` ("requests"), `src/client/frames.test.ts`

**Interfaces:**
- Produces, in `src/client/types.ts`:
  ```ts
  export type AnswerOf<C> = C extends { type: "recent" } ? RecentFrame
    : C extends { type: "changes" } ? ChangesAnswer
    : C extends { type: "diff" } ? DiffFrame : AckFrame;
  export type Send = <C extends RequestBody>(body: C) => Promise<AnswerOf<C>>;
  ```
- `HubClient.request<C extends RequestBody>(cmd: C, o?: { words?: number }): Promise<AnswerOf<C>>`. `sendVia`, `sendTo`, `useSend` and `useSendTo` are generic the same way.
- In `src/client/requests.ts`: `ANSWERS: { readonly [T in RequestBody["type"]]?: "recent" | "changes" | "diff" }` and `answerType(cmd: RequestBody): "ack" | "recent" | "changes" | "diff"`. Each pending request keeps what it expects; an answer of another type rejects it with `new Refusal("invalid", WRONG)`.
- The commit's longer refusal words are asked for by its caller (`{ words: COMMIT_WORDS_CHARS }` from `CommitSheet`), not looked up by `cmd.type` in the client (`HubClient.ts:435`).
- In `src/client/frames.ts`: `const SHAPES: { [T in ToPhone["type"]]: (v: Obj) => boolean }` replaces the `switch`; a frame type added to the generated `ToPhone` fails to compile until it has a shape.

- [ ] **Step 1: Write the failing tests**

```ts
it("an answer of the wrong kind is refused", async () => {
  const r = rig();
  ready(r);
  const asked = r.client.request({ type: "changes", session: "s" });
  const req = r.sockets.last.commandsOf("changes")[0]?.req;
  r.sockets.last.receive({ type: "ack", req });
  await expect(asked).rejects.toMatchObject({ code: "invalid", message: WRONG });
});
it("a late answer is still dropped", async () => {
  const r = rig();
  ready(r);
  const asked = r.client.request({ type: "changes", session: "s" });
  const req = r.sockets.last.commandsOf("changes")[0]?.req;
  r.sockets.last.receive({ type: "sessions", sessions: [] }); // the link is alive
  r.clock.advance(REQUEST_TIMEOUT_MS);
  await expect(asked).rejects.toMatchObject({ code: "lost" });
  expect(() => r.sockets.last.receive({ type: "changes", req, files: [], more: 0 })).not.toThrow();
  expect(r.client.state).toBe("ready");
});
```

Add to `src/protocol.typecheck.ts`: `const _answer: Promise<DiffFrame> = client.request({ type: "diff", session: "s", path: "p" });`.

- [ ] **Step 2: Run them**

Run: `npx jest src/client/HubClient.test.ts -t "answer" && npm run typecheck`
Expected: FAIL (the wrong answer resolves; `Promise<Ack>` is not `Promise<DiffFrame>`).

- [ ] **Step 3: Implement; delete the callers' guards**

`isChanges` and `isDiff` (`app/changes.tsx:98-99`) and their two `WRONG` branches go; so does the frame-type guard in `src/recent.ts:21-24` (its item cleaning stays) and the one in `src/deskCommand.ts:20`.

- [ ] **Step 4: Run the gate and `npm run contract`, then commit**

```bash
git commit -m "App: a request's answer is typed by its command, and a frame type the phone has no shape for no longer compiles"
```

### Task 16: Keepalive and subscriptions leave `HubClient`

Review: A1 (rest), P11 (two items), F4.

**Files:**
- Create: `src/client/keepalive.ts`, `src/client/subscriptions.ts`, `src/testing/clientRig.ts`
- Modify: `src/client/HubClient.ts`, `src/client/cursors.ts:37-49`
- Move tests: `src/client/HubClient.test.ts` splits into `HubClient.test.ts` (connection, hostile input), `HubClient.requests.test.ts`, `HubClient.subscriptions.test.ts`, `HubClient.keepalive.test.ts`, each importing `rig` and `ready` from `src/testing/clientRig.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/client/keepalive.ts — HubClient.ts:594-629
  export class Keepalive {
    constructor(o: { schedule: Schedule; now: () => number; ping: () => boolean; onDead: () => void });
    arm(): void;      // at welcome
    heard(): void;    // any inbound frame
    ponged(): void;
    stop(): void;     // at teardown
  }
  // src/client/subscriptions.ts — the five maps and HubClient.ts:455-484, 742-803
  export class Subscriptions {
    constructor(o: { cursors: Cursors; schedule: Schedule; ready: () => boolean;
      send: (cmd: { type: string } & Record<string, unknown>) => number | null;
      queue: (item: BatchItem) => void; failed: (session: string, refusal: Refusal) => void });
    want(session: string, fresh: boolean): void;
    drop(session: string): void;
    forget(session: string): void;
    welcomed(): void;                          // re-subscribe every wanted session
    takes(session: string): boolean;           // wanted and not settling: its frames are handed on
    acked(req: number): boolean;               // true when the req was a subscribe's or an unsubscribe's
    refused(frame: RefusedFrame): boolean;
    reset(): void;                             // at teardown
  }
  ```
- `HubClient`'s public API does not change. `Subscriptions` keeps a `Set` of settling sessions beside its map, and `Cursors.accept` changes `seq` in place when the journal is unchanged.

- [ ] **Step 1: Split the test file first, with no source change**

Run: `npx jest src/client`
Expected: PASS, the same number of tests as before the split.

- [ ] **Step 2: Extract `Keepalive`, run `npx jest src/client`, commit**

- [ ] **Step 3: Extract `Subscriptions`, run `npx jest src/client`**

- [ ] **Step 4: Verify the size**

Run: `wc -l src/client/HubClient.ts`
Expected: under 450 lines (it was 857).

- [ ] **Step 5: Run the gate, `npm run perf` and `npm run contract`, then commit**

```bash
git commit -m "App: the client's keepalive and subscriptions are units of their own"
```

### Task 17: `Fleet` gives up push registration, link resolution and background sends

Review: A2, C3 (`sendInBackground`), bugs 1 and 3.

**Files:**
- Create: `src/fleet/pairingAttempt.ts`, `src/fleet/push.ts`, `src/fleet/resolve.ts`, `src/fleet/handOver.ts`
- Test: `src/fleet/resolve.test.ts`, `src/fleet.test.ts`, `src/activity.test.ts`
- Modify: `src/fleet/fleet.ts`, `src/fleet/macLink.ts:184-252`, `src/activityDeny.ts:18-26,132-139`, `src/activity.ts:61-65,584-605`

**Interfaces:**
- Produces:
  - `class PairingAttempt { constructor(readonly id: string, readonly client: HubClient); cancelled: boolean; saving: boolean; replaced: MacLink | null }`. `Fleet` holds `private attempt: PairingAttempt | null` in place of `pairing`, `cancelled`, `saving`, `pairingId` and `replaced`.
  - `class PushRegistrar` in `src/fleet/push.ts`, constructed with `{ links: () => readonly MacLink[]; named: (link: MacLink, message: string) => string }`: `turnOn(): Promise<PushResult>`, `setKind(kind: keyof PushKinds, on: boolean): Promise<PushResult>`, `inTurn<T>(job: () => Promise<T>): Promise<T>`, `syncLink(link: MacLink): Promise<void>`. It owns `pushQueue`, `pushAll` and what `MacLink` had of push (`syncPush`, `sendOff`). `Fleet.turnOnNotifications` and `Fleet.setPushKind` delegate.
  - `approveNow(pairings: readonly Pick<Pairing, "id" | "channel">[], state: OctetState, link: ApproveLink): string | null | undefined` in `src/fleet/resolve.ts`, pure. `Fleet.approveNow` calls it.
  - `Fleet.sendInBackground(mac: string, body: RequestBody): Promise<"acked" | "refused" | "lost">`, in place of `(macs: readonly string[], body) => Promise<string[]>`, which both callers gave one Mac. `refused` when the Mac answered with a refusal; `lost` for a timeout, a dropped link, an unpaired state or a Mac with no link. `DenyFleet` (`src/activityDeny.ts:18-26`) and `ActivityFleet` change with it.
- `Fleet.load` adds each dropped pairing's id to `forget` in the same settings write that removes the pairing (`fleet.ts:242`), and takes it out again once its key is deleted.

- [ ] **Step 1: Write the failing tests**

```ts
// src/fleet/resolve.test.ts
const pairings = [{ id: M, channel: channelOf("mac") }];
const link = { channel: channelOf("mac"), raw: "s1", approval: 7 };
it("is undefined until that Mac has listed since its link was ready", () => {
  expect(approveNow(pairings, createOctetStore().getState(), link)).toBeUndefined();
});
it("names the session only while the link's approval is its front one", () => {
  const store = createOctetStore();
  store.getState().setHub(M, "ready");
  applyM(store, [{ v: 1, type: "sessions", sessions: [waiting("s1", gist(7))] }] as BatchItem[]);
  expect(approveNow(pairings, store.getState(), link)).toBe(k("s1"));
  expect(approveNow(pairings, store.getState(), { ...link, approval: 8 })).toBeNull();
  expect(approveNow(pairings, store.getState(), { ...link, channel: "ab".repeat(32) })).toBeNull();
});
```

In `src/activity.test.ts`, beside the background Deny tests: `it("a background Deny the Mac refuses is not sent again")` — deny in the background, answer the `answer` request with `refused` (`code: "invalid"`), bring the app to the front and the link to ready, and assert exactly one `answer` request was ever sent.

In `src/fleet.test.ts`, in the load block: `it("a pairing dropped at load whose key will not delete is forgotten at the next launch")` — save a pairing with a relay that is not a relay URL, make the keychain's `delete` reject once, run `init()`, and assert `(await loadSettings()).forget` holds its id; run a second `Fleet`'s `init()` and assert `forget` is empty and the key is gone.

- [ ] **Step 2: Run them**

Run: `npx jest src/fleet src/fleet.test.ts src/activity.test.ts`
Expected: FAIL (`resolve` not found; two `answer` requests; `forget` is empty).

- [ ] **Step 3: Extract in this order, running `npx jest src/fleet.test.ts src/hub.test.ts` after each: `resolve.ts`, `handOver.ts`, `pairingAttempt.ts`, `push.ts`**

`IslandDenies` holds a Deny only on `"lost"`.

- [ ] **Step 4: Verify the size**

Run: `wc -l src/fleet/fleet.ts`
Expected: under 550 lines (it was 802).

- [ ] **Step 5: Run the gate and `npm run contract`, then commit**

```bash
git commit -m "App: push registration, link resolution and background sends are out of the Fleet; a refused background Deny is not sent again"
```

### Task 18: The Live Activity's rules become pure functions

Review: A3, bug 2.

**Files:**
- Create: `src/activityDrive.ts`, `src/activityRegistrar.ts`
- Test: `src/activityDrive.test.ts`, `src/activityModel.test.ts` (new; the model's cases of `src/activity.test.ts:128-186,434-497` move here), `src/activity.test.ts`
- Modify: `src/activity.ts`, `src/activityModel.ts`, `src/testing/liveRig.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/activityDrive.ts
  export interface DriveInput {
    kind: ActivityKind; keyChanged: boolean; forced: boolean; live: boolean; dismissed: boolean;
    idleSince: number | null; now: number;
  }
  export interface DriveDecision { call: "start" | "update" | "end" | null; endIn: number | null }
  export function decideDrive(i: DriveInput): DriveDecision;   // the rule of activity.ts:403-418
  export function stateKey(s: ActivityState): string;          // moved from activity.ts:76

  // src/activityModel.ts
  export function pickOwner(i: { current: string | null; paired: readonly string[]; leadMac: string | null; inFront: boolean }): string | null;

  // src/activityRegistrar.ts — the six maps of activity.ts:140-150 and :560-661
  export class ActivityRegistrar {
    constructor(o: { fleet: ActivityFleet; schedule: Schedule; want: (mac: string) => RequestBody | null;
      inFront: () => boolean; settled: () => void });
    sync(mac: string): void; syncAll(): void; handOver(): void; reset(): void; stop(): void;
  }
  ```
- In `LiveActivity`: `private turnOff(endActivity: boolean)` holds the reset the two paths share (`:283-293`, `:307-318`); `running` is renamed `stepping`; the switch-off return in `attach()` (`:227-231`) calls `this.handOverSettled()` first when the app is not in front.
- `rig({ launch: "front" | "cold" })` in `src/testing/liveRig.ts` replaces the five inline rigs of `src/activity.test.ts` (`:559`, `:721`, `:909`, `:997`, `:1092`).

- [ ] **Step 1: Write the failing tests**

```ts
// src/activityDrive.test.ts
const base = { keyChanged: false, forced: false, live: false, dismissed: false, idleSince: null, now: 0 } as const;
it("starts on a change, updates a live one, and leaves a quiet one alone", () => {
  expect(decideDrive({ ...base, kind: "running", keyChanged: true })).toEqual({ call: "start", endIn: null });
  expect(decideDrive({ ...base, kind: "approval", keyChanged: true, live: true })).toEqual({ call: "update", endIn: null });
  expect(decideDrive({ ...base, kind: "running", live: true })).toEqual({ call: null, endIn: null });
});
it("a forced drive shows a live one again, but starts nothing over a dismissal", () => {
  expect(decideDrive({ ...base, kind: "running", forced: true, live: true })).toEqual({ call: "update", endIn: null });
  expect(decideDrive({ ...base, kind: "running", forced: true, dismissed: true })).toEqual({ call: null, endIn: null });
  expect(decideDrive({ ...base, kind: "running", forced: true })).toEqual({ call: "start", endIn: null });
});
it("ends a done one IDLE_END_MS after every session went idle, and says when to look again", () => {
  expect(decideDrive({ ...base, kind: "done", live: true, idleSince: 0, now: 60_000 })).toEqual({ call: null, endIn: IDLE_END_MS - 60_000 });
  expect(decideDrive({ ...base, kind: "done", live: true, keyChanged: true, idleSince: 0, now: 60_000 })).toEqual({ call: "update", endIn: IDLE_END_MS - 60_000 });
  expect(decideDrive({ ...base, kind: "done", live: true, idleSince: 0, now: IDLE_END_MS })).toEqual({ call: "end", endIn: null });
  expect(decideDrive({ ...base, kind: "done", keyChanged: true })).toEqual({ call: null, endIn: null });
});

// src/activityModel.test.ts
it("picks the lead's Mac in front, else keeps the owner, else the first paired", () => {
  expect(pickOwner({ current: "a", paired: ["a", "b"], leadMac: "b", inFront: true })).toBe("b");
  expect(pickOwner({ current: "a", paired: ["a", "b"], leadMac: "b", inFront: false })).toBe("a");
  expect(pickOwner({ current: "gone", paired: ["a", "b"], leadMac: null, inFront: true })).toBe("a");
  expect(pickOwner({ current: "a", paired: ["a"], leadMac: "unpaired", inFront: true })).toBe("a");
  expect(pickOwner({ current: null, paired: [], leadMac: null, inFront: true })).toBeNull();
});
```

In `src/activity.test.ts`: `it("launched in the background with the switch off, the hand-over's hold is released")` — `liveActivity: false` saved, `rig({ launch: "cold" })`, fire a token event, and assert `live.handOversSettled` is 1 once the settings and the pairings are read.

- [ ] **Step 2: Run them**

Run: `npx jest src/activityDrive.test.ts src/activityModel.test.ts src/activity.test.ts`
Expected: FAIL (modules not found; `handOversSettled` is 0).

- [ ] **Step 3: Extract in this order, running `npx jest src/activity.test.ts` after each: `turnOff`, `decideDrive` and `stateKey`, `pickOwner`, `ActivityRegistrar`**

`step()` keeps the I/O and calls `decideDrive`; `chooseOwner()` keeps the save and calls `pickOwner`.

- [ ] **Step 4: Run the gate, then commit**

```bash
git commit -m "App: when the Live Activity starts, updates, ends and which Mac owns it are pure rules with tests of their own"
```

### Task 19: The store's batch reducer is a function, and the store imports no UI

Review: A4, D4.

**Files:**
- Create: `src/store/batches.ts`
- Test: `src/store/batches.test.ts`, `src/store.test.ts`
- Modify: `src/store/core.ts:160-399`, `src/store/hooks.ts`, `src/model/session.ts:425-445`

**Interfaces:**
- Produces:
  ```ts
  // src/store/batches.ts
  export type BatchState = Pick<OctetState, "slices" | "bySession" | "hubs" | "listed" | "current" | "answered">;
  export function reduceBatches(st: BatchState, batches: readonly Batch[]):
    { patch: Partial<OctetState> | null; ended: (string[] | null)[] };
  // src/store/core.ts
  export function initialData(): Pick<OctetState, "sessions" | "slices" | "bySession" | "hubs" | "tried" | "listed"
    | "current" | "taskOpen" | "drafts" | "sent" | "answered" | "replyTo">;
  export function createOctetStore(o?: { onReset?: (mac?: string) => void }): OctetStore;
  ```
- `applyBatches` is `const { patch, ended } = reduceBatches(get(), batches); if (patch) set(patch); return ended;`.
- `createOctetStore` no longer imports `clearParsed` or `hideToastOf`. The app's store (`src/store/hooks.ts`) passes `onReset: (mac) => { clearParsed(); hideToastOf(mac); }`.
- `reduceView`'s `same` becomes `(Object.keys(v) as (keyof SessionView)[]).every((key) => v[key] === view[key])`.

- [ ] **Step 1: Write the failing tests**

```ts
// src/store/batches.test.ts
it("gives no patch for a batch that changes nothing", () => {
  const st = createOctetStore().getState();
  expect(reduceBatches(st, [{ mac: M, frames: [] }])).toEqual({ patch: null, ended: [[]] });
});
it("patches only what a list changed", () => {
  const st = createOctetStore().getState();
  const { patch } = reduceBatches(st, [{ mac: M, frames: keyed([{ v: 1, type: "sessions", sessions: [info("a")] }] as BatchItem[]) }]);
  expect(Object.keys(patch ?? {}).sort()).toEqual(["listed", "sessions", "slices"]);
});

// src/store.test.ts
it("a reset puts every data field back as a new store has it", () => {
  const store = createOctetStore();
  applyM(store, [{ v: 1, type: "sessions", sessions: [info("a")] }] as BatchItem[]);
  store.getState().setTaskOpen(true);
  store.getState().reset();
  const fresh = initialData();
  for (const key of Object.keys(fresh) as (keyof typeof fresh)[]) expect([key, store.getState()[key]]).toEqual([key, fresh[key]]);
});
it("a store made without onReset touches no cache", () => {
  const text = "kept";
  doneBlocks(text);
  createOctetStore().getState().reset();
  expect(cachedBytes()).toBeGreaterThan(0);
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/store`
Expected: FAIL (`batches` not found; `cachedBytes()` is 0).

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the gate, `npm run perf` and `npm run contract`, then commit**

```bash
git commit -m "App: the store's batch reducer is a pure function, and the store no longer reaches into the Markdown cache or the toasts"
```

---

## Phase 5: Screens and components

### Task 20: The Changes screen's loader is a class with its own tests

Review: A5.

**Files:**
- Create: `src/changesLoader.ts`
- Test: `src/changesLoader.test.ts`
- Modify: `app/changes.tsx:54-99,160-356`, `src/changes.ts`

**Interfaces:**
- Consumes: `Send` (Task 15), `Schedule` (Task 4), `diffRows` (Task 9).
- Produces:
  ```ts
  export interface ChangesView {
    listing: Listing;                         // the screen's type, moved here with Diff
    expanded: ReadonlySet<string>;
    diffs: ReadonlyMap<string, Diff>;
    branch: string | null;
  }
  export class ChangesLoader {
    constructor(o: { session: string; file: string; send: Send; schedule?: Schedule });
    subscribe: (fn: () => void) => () => void;
    snapshot: () => ChangesView;
    /** The link is ready (asks for the listing) or not (nothing more is asked). */
    online(ready: boolean): void;
    load(pull: boolean): void;
    toggle(raw: string): void;
    stop(): void;
  }
  export function useChangesLoader(session: string, file: string, send: Send, ready: boolean): { view: ChangesView; loader: ChangesLoader };
  ```
- `DIFFS_AT_ONCE`, `BUSY_RETRIES`, `BUSY_RETRY_MS`, `NOT_A_REPOSITORY` and the two words `ASK_AGAIN`, `LOADING_DIFF` live in `src/changes.ts`.

- [ ] **Step 1: Write the failing tests**

```ts
const file = (path: string): FileChange => ({ path, add: 1, del: 0, binary: false, status: "M" });
function rig() {
  const clock = new FakeClock();
  const asked: { cmd: RequestBody; resolve: (frame: unknown) => void; reject: (error: unknown) => void }[] = [];
  const send = ((cmd: RequestBody) => new Promise((resolve, reject) => asked.push({ cmd, resolve, reject }))) as Send;
  const loader = new ChangesLoader({ session: "s", file: "", send, schedule: clock.schedule });
  return { clock, asked, loader, diffs: () => asked.filter((a) => a.cmd.type === "diff") };
}
it("asks for at most two diffs at once, in the order the files were opened", async () => {
  const r = rig();
  r.loader.online(true);
  r.asked[0]?.resolve({ type: "changes", files: ["a", "b", "c"].map(file), more: 0 });
  await settle();
  for (const raw of ["a", "b", "c"]) r.loader.toggle(raw);
  expect(r.diffs().map((a) => (a.cmd as { path: string }).path)).toEqual(["a", "b"]);
  r.diffs()[0]?.resolve({ type: "diff", text: "", clipped: false, binary: false });
  await settle();
  expect(r.diffs()).toHaveLength(3);
});
it("asks again for a diff the Mac was too busy for, three times, then shows its words", async () => {
  const r = rig();
  r.loader.online(true);
  r.asked[0]?.resolve({ type: "changes", files: [file("a")], more: 0 });
  await settle();
  r.loader.toggle("a");
  for (let i = 0; i < 4; i++) {
    r.diffs()[i]?.reject(new Refusal("busy", "Busy"));
    await settle();
    r.clock.advance(500);
  }
  expect(r.diffs()).toHaveLength(4);
  expect(r.loader.snapshot().diffs.get("a")).toEqual({ state: "failed", text: "Busy" });
});
it("drops an answer to an older listing", async () => {
  const r = rig();
  r.loader.online(true);
  r.loader.load(true);
  r.asked[0]?.resolve({ type: "changes", files: [file("old")], more: 0 });
  await settle();
  expect(r.loader.snapshot().listing.state).toBe("loading");
});
```

- [ ] **Step 2: Run them**

Run: `npx jest src/changesLoader.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Move the logic of `app/changes.tsx:160-356` into the class; the screen keeps layout, the commit sheet and `useChangesLoader`**

- [ ] **Step 4: Verify**

Run: `npx jest src/changesScreen.test.tsx` — Expected: PASS, unchanged.
Run: `grep -c "useRef" app/changes.tsx` — Expected: `2` or fewer (it was 12).
Run: `grep -c "eslint-disable" app/changes.tsx` — Expected: `0`.

- [ ] **Step 5: Run the gate, then commit**

```bash
git commit -m "App: the Changes screen's listing and diff queue are a class with tests of their own"
```

### Task 21: Allow all and pull to refresh leave the Inbox

Review: A5.

**Files:**
- Modify: `src/approvals.ts`, `src/fleet/hooks.ts`, `app/index.tsx:102-189,228-287`
- Test: `src/approvals.test.ts`, `src/fleet/hooks.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // src/approvals.ts
  export function useAllowAll(o: {
    needs: readonly InboxItem[];           // the Needs you cards
    ready: ReadonlySet<string>;            // the Macs whose link is ready
    macs: ReadonlyMap<string, string>;     // every paired Mac
    showing: boolean;                      // the Needs you tab is up
    covered: boolean;                      // the drawer or another screen is over the cards
    send: Send;
    ledger: AnswerLedger;
  }): { count: number; show: boolean; armed: boolean; busy: boolean; failure: string | null; press: () => void };
  // src/fleet/hooks.ts
  export function useFleetRefresh(): { refreshing: boolean; refresh: () => void };
  ```
- `useAllowAll` holds everything of `app/index.tsx:102-189` but the ledger's creation: the answerable list, the batch key, `useArm`, the `shown`, `down`, `readyNow` and `drops` refs, and `allowEvery`. `useFleetRefresh` holds `:228-287` and the two timings (`LIVE_PULL_MS`, `REFRESH_MAX_MS`); it needs no lint suppression.

- [ ] **Step 1: Write the failing tests**

```tsx
// src/approvals.test.ts
it("a link that dropped during Face ID answers nothing", async () => {
  let pass: (result: { success: boolean }) => void = () => undefined;
  (LocalAuthentication.authenticateAsync as jest.Mock).mockReturnValue(new Promise((resolve) => (pass = resolve)));
  const send = jest.fn(() => Promise.resolve({ type: "ack", req: 1 })) as unknown as Send;
  const needs = [card("a", 1), card("b", 2)];              // two whole approvals on Mac M
  const props = { needs, macs: new Map([[M, "mac"]]), showing: true, covered: false, send, ledger: createAnswerLedger() };
  const { result, rerender } = renderHook((ready: ReadonlySet<string>) => useAllowAll({ ...props, ready }), { initialProps: new Set([M]) });
  await flush(ARM_MS);
  await act(async () => result.current.press());   // the settings are read, then Face ID is up
  rerender(new Set());          // the link drops while Face ID is up
  rerender(new Set([M]));       // and comes back
  await act(async () => pass({ success: true }));
  expect(send).not.toHaveBeenCalled();
});
it("answers each whole approval once when nothing moved", async () => {
  // as above without the two rerenders
  expect(send).toHaveBeenCalledTimes(2);
});
```

`card(id, approvalId)` builds an `InboxItem` with `inboxOf` from `waiting(id, gist(approvalId))`. `ARM_MS` is the arm's 400 ms, exported from `src/approvals.ts`. Face ID is on by default (`DEFAULT_SETTINGS.faceId`).

- [ ] **Step 2: Run them**

Run: `npx jest src/approvals.test.ts -t "Face ID"`
Expected: FAIL, `useAllowAll` is not exported.

- [ ] **Step 3: Move the two blocks out of `app/index.tsx`**

- [ ] **Step 4: Verify**

Run: `npx jest src/inboxScreen.test.tsx src/fleetScreens.test.tsx src/perf.scale.test.tsx` — Expected: PASS, unchanged.
Run: `grep -c "eslint-disable\|onBatch\|\.retry()" app/index.tsx` — Expected: `0`.

- [ ] **Step 5: Run the gate, then commit**

```bash
git commit -m "App: Allow all and pull to refresh are hooks with tests of their own, and the Inbox no longer talks to a client"
```

### Task 22: Pairing and incoming links leave their screens

Review: A5.

**Files:**
- Create: `src/pairing.ts`, `src/incoming.ts`, `src/components/NotificationsStep.tsx` (from `app/pair.tsx:334-390`)
- Modify: `app/pair.tsx:49-163`, `app/_layout.tsx:82-158`, `src/navigation.ts`, `app/+native-intent.ts:16`

**Interfaces:**
- Produces:
  ```ts
  // src/pairing.ts
  export function usePairing(fleet: Fleet, opened?: string): {
    link: string; name: string; parsed: PairLink | null; problem: string | null; error: string | null;
    busy: boolean; code: string | null; entering: boolean;
    setLink(text: string): void; setName(text: string): void; onScan(data: string): void;
    enter(): void; pair(): void; cancel(): void;
  };
  // src/incoming.ts
  export type Incoming = { kind: "tap"; tap: Tap } | { kind: "approve"; url: string };
  export function useIncoming(fleet: Fleet, gate: { status: HubStatus; offer: boolean }): void;
  ```
- `useIncoming` holds one queue and one gate for both kinds: an item that arrives while `status` is `"loading"` or `offer` is true waits; of each kind only the newest waits. It registers `watchTaps` and `watchApproveLinks` once. The counter the shell called `links` is `linkSeq` here.
- `isPairUrl` moves from `app/+native-intent.ts:16` to `src/navigation.ts`, beside `isApproveUrl`.

- [ ] **Step 1: Move the code; write no new test yet**

Run: `npx jest src/pair.test.tsx src/layout.test.tsx src/approveLink.test.tsx src/machines.test.tsx`
Expected: PASS, unchanged. These files already hold the flows through the screens.

- [ ] **Step 2: Add the one case the screens could not reach**

In `src/approveLink.test.tsx`: `it("a tap and a link that both came during the notifications step are both handled, the tap first")` — with `offer` true, deliver a tap for session `a` and an approve link for session `b`; finish the offer; assert the app ends on `b`'s session with `a`'s beneath it in the stack.

- [ ] **Step 3: Verify the shell shrank**

Run: `grep -c "useEffect\|useLayoutEffect" app/_layout.tsx`
Expected: `6` or fewer (it was 9).

- [ ] **Step 4: Run the gate, then commit**

```bash
git commit -m "App: the pairing flow and the routing of taps and links are hooks; the shell and the Pair screen only draw"
```

### Task 23: `PromptLine` keeps the layout; its behaviours become hooks

Review: A6.

**Files:**
- Create: `src/promptLine.ts`
- Test: `src/promptLine.test.ts`
- Modify: `src/prompt.ts`, `src/components/PromptLine.tsx:198-233,277-308,395-406`

**Interfaces:**
- Produces, in `src/prompt.ts` (pure): `nextMode(current: Mode, offered: readonly Mode[] | null): Mode | null`, `PLACEHOLDER` and `placeholderFor(...)`, moved from `PromptLine.tsx:19-63` as they are, with their tests; and `sendLabelOf(o: { command: string | null; steers: boolean; running: boolean }): string`, the rule of `PromptLine.tsx:427` (`Run <command>`, else `Steer`, else `Queue`, else `Send`).
- In `src/promptLine.ts`:
  - `useModeCycle(o: { session: string; mode: Mode; modes: readonly Mode[]; run: Action["run"]; blocked: boolean }): { current: Mode; canCycle: boolean; cycle: () => void }`
  - `useRecall(session: string, text: string, setText: (text: string) => void): { canUp: boolean; up: () => void; forget: () => void }`
  - `useReplyFocus(session: string, field: RefObject<TextInput | null>): void`
  - `useDenyThenPrompt(permission: Permission, sendText: (kind: "prompt" | "steer", text: string) => void): { denying: boolean; denyThenPrompt: (text: string, approval: number) => Promise<void> }`

- [ ] **Step 1: Write the failing tests**

```ts
it("labels the send key for what a return would do", () => {
  expect(sendLabelOf({ command: "/export", steers: true, running: true })).toBe("Run /export");
  expect(sendLabelOf({ command: null, steers: true, running: true })).toBe("Steer");
  expect(sendLabelOf({ command: null, steers: false, running: true })).toBe("Queue");
  expect(sendLabelOf({ command: null, steers: false, running: false })).toBe("Send");
});
it("recalls what was sent, newest first, and stops at the oldest", () => {
  octetStore.getState().remember(k("s"), "one");
  octetStore.getState().remember(k("s"), "two");
  let text = "";
  const { result } = renderHook(() => useRecall(k("s"), text, (t) => (text = t)));
  act(() => result.current.up());
  expect(text).toBe("two");
});
```

The existing cases for `nextMode` and `placeholderFor` move from `src/components/promptLine.test.tsx` to `src/prompt.test.ts` unchanged.

- [ ] **Step 2: Run them**

Run: `npx jest src/promptLine.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Move the four behaviours and the three pure functions**

- [ ] **Step 4: Verify**

Run: `npx jest src/components/promptLine.test.tsx src/components/keyBar.test.tsx src/components/slashMenu.test.tsx src/components/deskCommands.test.tsx src/perf.render.test.tsx` — Expected: PASS, unchanged.
Run: `wc -l src/components/PromptLine.tsx` — Expected: under 380 lines (it was 507).

- [ ] **Step 5: Run the gate, then commit**

```bash
git commit -m "App: the prompt line's mode cycle, recall, reply focus and deny-then-prompt are hooks"
```

### Task 24: The header, the menu, the drawer and Settings shed their second jobs

Review: A6, A5 (Settings), D6 (`CommitSheet`).

**Files:**
- Create: `src/components/SessionInfoSheet.tsx`, `src/catalog.ts`, `src/hooks/useModalGone.ts`, `src/components/DrawerRows.tsx`, `src/components/DrawerHost.tsx`, `src/components/settings/MachinesCard.tsx`, `src/components/settings/NotifyCard.tsx`, `src/components/settings/FaceIdCard.tsx`, `src/components/settings/LiveActivityCard.tsx`
- Test: `src/catalog.test.ts`
- Modify: `src/components/ConvoHeader.tsx:115-186,232-301`, `src/components/ModelModeMenu.tsx:38-60,274-287,326-351,393`, `src/components/Drawer.tsx:82-174,391-476`, `app/settings.tsx`, `src/components/CommitSheet.tsx:93-114`, `app/changes.tsx`, `app/_layout.tsx:10`

**Interfaces:**
- Consumes: `Sheet` (Task 12), `useSettings` (Task 7), `useSingleFlight` (Task 13).
- Produces:
  - `SessionInfoSheet(p: { session: string; send: Send; catalog: CatalogInfo | null; head: SessionHead; workspace: string | undefined; live: boolean; phase: Phase; offline: boolean; onClose: () => void; onChanges: () => void })`, which owns the End-session flow. `ConvoHeader` keeps `info: boolean`.
  - `src/catalog.ts`: `groupsOf(catalog: CatalogInfo, engine: Engine)` and `keyOfModel(m: ModelInfo)` (moved as they are) and `sameModel(a: { engine: Engine; selection: string } | null | undefined, b: { engine: Engine; selection: string } | null | undefined): boolean`.
  - `useModalGone(visible: boolean, onGone: () => void, ms: number): { onDismiss: () => void }` — the iOS dismissal timer of `ModelModeMenu.tsx:326-351`.
  - `CommitSheet` takes `initialMessage: string` and `send: Send` as props and no longer imports the store or `useSend`.
  - Each Settings card takes what it shows as props and owns its own error line.

- [ ] **Step 1: Write the failing test**

```ts
it("two models are the same only by engine and selection", () => {
  expect(sameModel({ engine: "claude", selection: "sonnet" }, { engine: "claude", selection: "sonnet" })).toBe(true);
  expect(sameModel({ engine: "claude", selection: "sonnet" }, { engine: "codex", selection: "sonnet" })).toBe(false);
  expect(sameModel(null, { engine: "claude", selection: "sonnet" })).toBe(false);
});
it("groups a catalog's models by engine, the session's engine first", () => {
  const all = catalog([model("claude", "opus"), model("codex", "gpt"), model("claude", "sonnet"), model("claude", "opus")]);
  const groups = groupsOf(all, "codex");
  expect(groups.map((g) => g.engine)).toEqual(["codex", "claude"]);
  expect(groups[1]?.models.map((m) => m.selection)).toEqual(["opus", "sonnet"]);
});
```

Build `catalog` and `model` from the builders `src/convoHeader.test.tsx` uses.

- [ ] **Step 2: Run it**

Run: `npx jest src/catalog.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Extract each piece, running its screen test after each**

`src/convoHeader.test.tsx`, `src/sessionScreen.test.tsx`, `src/drawer.test.tsx`, `src/settingsScreen.test.tsx`, `src/commitSheet.test.tsx`.

- [ ] **Step 4: Verify**

Run: `wc -l src/components/ConvoHeader.tsx src/components/Drawer.tsx app/settings.tsx`
Expected: each under 300 lines (they were 301, 478 and 419).

- [ ] **Step 5: Run the gate, then commit**

```bash
git commit -m "App: Session info, the catalog's rules, the drawer's rows and each Settings card are units of their own"
```

---

## Phase 6: Live Activity contract and names

### Task 25: The content state has one shape on the TypeScript side

Review: B7 (TypeScript half), C3, D5.

**Files:**
- Modify: `modules/octet-live/index.ts:13-56,163-171`, `modules/octet-live/src/OctetLiveModule.ts:10-17`, `src/activityDrive.ts`, `src/activity.ts:47-58,123,524-527`, `src/activityDeny.ts:87-99`, `scripts/mascot.mjs:24`, `src/mascot/widgetImages.test.ts:64-68`, `modules/octet-live/native.test.ts:130`
- Test: `src/activityDrive.test.ts`, `modules/octet-live/index.test.ts`

**Interfaces:**
- `NativeActivityState` goes; the native `start` and `update` take `ActivityState`.
- `stateKey` is built from `Object.keys(ACTIVITY_STATE_FIELDS)`, joined with `"\n"`. The field order there is today's order, so the key is the same string.
- `DenyEvent.id` is required. `TokenEvent` splits into `StartTokenEvent { token: string }` and `ActivityTokenEvent { token: string | null; activity: string }`; the `""` key in `LiveActivity.activities` goes.
- `const nativeLive: LiveApi = octetLive` replaces the ten-function relisting (`activity.ts:47-58`).
- `scripts/mascot.mjs` exports `WIDGET_POSES: Record<ActivityKind, string>`; the two tests import it.

- [ ] **Step 1: Write the failing test**

```ts
it("the state's key changes when any field of the content state does", () => {
  const state: ActivityState = { kind: "running", session: "s", mac: "m", since: 1, approvals: 0 };
  const other: ActivityState = { kind: "done", session: "t", mac: "n", since: 2, approvals: 1 };
  for (const field of Object.keys(ACTIVITY_STATE_FIELDS) as (keyof ActivityState)[]) {
    expect([field, stateKey({ ...state, [field]: other[field] })]).not.toEqual([field, stateKey(state)]);
  }
  expect(stateKey(state)).toBe("running\ns\nm\n1\n0");
});
```

- [ ] **Step 2: Run it**

Run: `npx jest src/activityDrive.test.ts -t "key"`
Expected: PASS for the last line only if the order held; FAIL to compile until `stateKey` reads `ACTIVITY_STATE_FIELDS`.

- [ ] **Step 3: Implement; give an id to each test event that sent a Deny without one (`src/activity.test.ts:564` and the like)**

- [ ] **Step 4: Run the gate, then commit**

```bash
git commit -m "App: the Live Activity's content state is typed once in TypeScript, and its events carry what the native side always sends"
```

### Task 26: The Swift shares its constants and is type-checked

Review: B7 (Swift half), D5, F5. Needs a Mac with Xcode; jest alone cannot prove it.

**Files:**
- Create: `modules/octet-live/ios/OctetLiveShared.swift`, `targets/octet-live/_shared/OctetLiveShared.swift` (the same bytes), `scripts/swift-check.sh`
- Create: `modules/octet-live/native.contract.test.ts`, `modules/octet-live/native.source.test.ts` (from `native.test.ts`, which goes)
- Modify: `src/activityDeny.ts:15` (`DENY_MAX_AGE_MS` exported), `modules/octet-live/ios/OctetLiveModule.swift:8-26`, `targets/octet-live/OctetLiveWidget.swift:10-13,73-93`, `targets/octet-live/_shared/DenyIntent.swift:34-68`, `package.json`, `README.md:354-357`

**Interfaces:**
- Produces:
  ```swift
  enum OctetLiveKeys {
    static let appGroup = "group.dev.octet.mobile"
    static let denyPrefix = "deny."
    static let deniedPrefix = "denied."
  }
  enum OctetLiveLimits {
    static let entries = 64
    static let entriesBytes = 65536
    static let deniesWaiting = 16
    static let denyMaxAge: TimeInterval = 600
    static let staleAfter: TimeInterval = 900
  }
  ```
  These replace `OctetLiveModule.swift:8-26` (`appGroup`, `entriesByteLimit`, `entriesLimit`, `denyPrefix`, `deniedPrefix`, `denyMaxAge`, `staleAfter`), `OctetLiveWidget.swift:10-13` and the literals of `DenyIntent.swift:34-67`. Where a file's literal differs from this list, the file is right and the list is corrected.
- In the widget: `enum Kind: String { case running, approval, done }` with `init(wire: String)` falling back to `.running`, and one `var look: (pose: String, title: String, showsTimer: Bool)`, replacing the string comparisons at `OctetLiveWidget.swift:73-90,138,244,258,299`. `extension View { func dimmed(_ stale: Bool) -> some View }` replaces the nine `.opacity(shown.stale ? staleOpacity : 1)`.
- `npm run swift:check` runs `scripts/swift-check.sh`: `xcrun --sdk iphonesimulator swiftc -typecheck -parse-as-library -target arm64-apple-ios17.2-simulator` over `targets/octet-live/*.swift` and `targets/octet-live/_shared/*.swift`. Where `xcrun` is missing it prints `swift:check skipped: no Xcode` and exits 0.

- [ ] **Step 1: Write the failing contract tests in `native.contract.test.ts`**

```ts
const SWIFT_FILES = [
  "modules/octet-live/ios/OctetLiveModule.swift", "modules/octet-live/ios/OctetLiveShared.swift",
  "targets/octet-live/OctetLiveWidget.swift", "targets/octet-live/_shared/DenyIntent.swift", "targets/octet-live/_shared/OctetLiveShared.swift",
];
const shared = read("modules", "octet-live", "ios", "OctetLiveShared.swift");
const value = (name: string): string | undefined => new RegExp(`static let ${name}(?:: \\w+)? = "?([^"\\n]+)"?`).exec(shared)?.[1];
it("the two copies of the shared constants are the same bytes", () => {
  expect(read("targets", "octet-live", "_shared", "OctetLiveShared.swift")).toBe(shared);
});
it("each shared constant is the TypeScript one", () => {
  expect(value("appGroup")).toBe(APP_GROUP);
  expect(Number(value("entries"))).toBe(ENTRIES_LIMIT);
  expect(Number(value("entriesBytes"))).toBe(ENTRIES_BYTES);
  expect(Number(value("deniesWaiting"))).toBe(DENIES_HELD);
  expect(Number(value("denyMaxAge")) * 1_000).toBe(DENY_MAX_AGE_MS);   // exported from src/activityDeny.ts by this task
});
it("no Swift file spells the App Group out again", () => {
  for (const file of SWIFT_FILES.filter((f) => !f.endsWith("OctetLiveShared.swift"))) expect([file, read(...file.split("/")).includes(APP_GROUP)]).toEqual([file, false]);
});
```

- [ ] **Step 2: Run them**

Run: `npx jest modules/octet-live/native.contract.test.ts`
Expected: FAIL, the shared file does not exist.

- [ ] **Step 3: Split `native.test.ts`**

The cross-file contracts (names, the content state's fields, the App Group, entitlements, the iOS floor, `STALE_AFTER` against the Rust value) go to `native.contract.test.ts`. The statement and spacing pins go to `native.source.test.ts`, under a first-line comment saying a Swift refactor is expected to edit it.

- [ ] **Step 4: Write the shared file, the `Kind` enum and `dimmed`; update the pins in `native.source.test.ts` that the edits move**

- [ ] **Step 5: Type-check and build**

Run: `npm run swift:check` — Expected: no diagnostics.
Run: `npx expo prebuild --platform ios --clean`, then build the app scheme for an iOS 17.2+ simulator — Expected: the build succeeds and the app launches.
Then update `README.md:354-357` and `native.contract.test.ts`'s first comment to say what is now checked and how.

- [ ] **Step 6: Run the gate, then commit. The owner runs the README's device-pass items for the Live Activity before this phase merges.**

```bash
git commit -m "App: the widget and the module share one file of constants, the widget names its kinds, and the Swift is type-checked"
```

### Task 27: Names say what things are; the README says what is true

Review: E1, E2, F4 (test layout).

**Files:**
- Move: `src/hub.ts` → `src/fleet/index.ts`; `src/store.ts` → `src/store/index.ts`; `src/session.ts` → `src/conversationWords.ts`; `src/sessions.ts` → `src/sessionWords.ts`; `src/dev/cryptoBench.ts` → `src/diagnostics/cryptoBench.ts`; `src/mascot/mascot.test.ts` → `src/mascot/poses.test.ts`
- Move tests: `src/store.test.ts` → `src/store/core.test.ts`, `feed.test.ts`, `views.test.ts`, `hooks.test.ts`; `src/hub.test.ts` and `src/fleet.test.ts` → `src/fleet/fleet.pairing.test.ts`, `fleet.unpair.test.ts`, `fleet.lifecycle.test.ts`, `fleet.push.test.ts`, sharing `src/testing/fleetRig.ts`; the route tests (`src/*Screen.test.tsx`, `src/pair.test.tsx`, `src/layout.test.tsx`) → `src/screens/<route>.<concern>.test.tsx`; `src/approveLink.test.tsx`, `src/holdRace.test.tsx`, `src/keyRoute.test.tsx`, `src/machines.test.tsx`, `src/fleetScreens.test.tsx` → `src/flows/`; `src/components/{permissionCard,keyBar,promptLine,slashMenu}.test.tsx` → the component's own case
- Modify: every importer; `README.md`; `app/_layout.tsx:28`; `src/fleet/hooks.ts:1`; `src/theme.ts:52-54`; `app/settings.tsx:374-375`

**Interfaces:**
- Renames, each with every use: `hub` (the singleton in `src/fleet/hooks.ts:10`) → `fleet`; `useHubController` → `useFleet`; `HubContext` → `FleetContext`; `useHub` → `useLinkState`; `Tone` in `src/inbox.ts` → `CardTone`.
- Test files follow one rule, written into the README under "Local development": a unit's test sits beside it with its name and case, plus an optional concern (`Unit.concern.test.tsx`); a route's tests are `src/screens/<route>.<concern>.test.tsx`, their first line naming the `app/` file; a flow across screens is in `src/flows/`.
- A `describe` is named for a behaviour: `src/fleet.test.ts:1074`'s "fix round 1" cases join the block each one belongs to.

- [ ] **Step 1: Do the source renames with `git mv` and a search-and-replace per name; run `npm run typecheck` after each**

- [ ] **Step 2: Move and split the test files; no test body changes**

Run: `npx jest --ci 2>&1 | tail -5`
Expected: 1,905 tests plus the ones this plan added, all passing. Count them before and after the move: the number must not drop.

- [ ] **Step 3: Verify**

Run: `ls src/*.test.ts src/*.test.tsx 2>/dev/null | wc -l` — Expected: only tests of a unit that sits in `src/` itself.
Run: `grep -rn "useHubController\|HubContext\|\"\./hub\"\|/hub\"" app src modules | wc -l` — Expected: `0`.
Run: `wc -l src/**/*.test.ts* | sort -rn | head -3` — Expected: no test file over 800 lines.

- [ ] **Step 4: Bring the comments and the README up to date**

- `app/_layout.tsx:28` and `src/fleet/hooks.ts:1`: the context's default is the app's `Fleet`; only tests provide another.
- `src/theme.ts:52-54`: say which screens use `caption`, `title` and `display`, or what the owner decided about them.
- `app/settings.tsx:374-375`: `SwitchRow`'s `first` says what the code does.
- README, "Screens": Settings has five cards, **Encryption speed** among them. "Performance notes": the settings are read once; a finished reply is parsed once.

- [ ] **Step 5: Run the gate, `npm run perf` and `npm run contract`, then commit**

```bash
git commit -m "App: the Fleet is called the fleet, a link's state a link state, and each test sits beside what it tests"
```

---

## Self-review

- **Spec coverage.** A1 → 14, 15, 16. A2 → 17. A3 → 18. A4 → 19. A5 → 20, 21, 22, 24. A6 → 10, 23, 24. A7 → out of scope. B1 → 13. B2, B3 → 12. B4 → 11. B5 → 4, 13. B6 → 4, 5. B7 → 25, 26. B8 → 3. C1, C2, C3 → 6, 17, 25. D1, D2 → 15. D3 → 7. D4 → 19. D5 → 25, 26 (kinds); routes out of scope. D6 → 4, 13, 24. D7 → 1. E1, E2 → 27. F1, F2, F3, F7 → 2. F4 → 3, 16, 27. F5 → 26. F6 → 3. P1 → 7. P2 → 8. P3 → 9. P4, P5 → 10. P6 to P12 → out of scope, with the reason. P13 → 2, 3. Bugs 1 to 7 → 17, 18, 17, 4, 5, 14, 6. Bugs 8 and 9 → out of scope (a device check, an owner decision).
- **Names across tasks.** `Schedule` and `settleOnce` (4) are used by 14, 16, 17, 18, 20. `Send` moves to `src/send.ts` in 13 and becomes generic in 15; 20 and 21 consume the generic one. `WRONG` (4) is the message in 15. `info`, `waiting`, `settle`, `flush` (3) and `M`, `k`, `keyed`, `applyM` (`src/testing/keys.ts`, 1) are what the later tests call. `stateKey` is made in 18 and rebuilt in 25. `useHub` keeps its name until 27.
- **Line references** are to `f770eca`. Each task moves code, so a later task's references are to that commit's text, not to line numbers after earlier tasks; search for the quoted name when a number no longer fits.
