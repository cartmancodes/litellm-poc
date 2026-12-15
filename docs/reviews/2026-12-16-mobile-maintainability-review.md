# Mobile app maintainability and performance review — 2026-12-16

## Scope and result

This review covered `apps/mobile` at `f770eca`: about 20,800 lines of app source (TypeScript and
Swift) and about 24,000 lines of tests. It asked two questions: what makes this code expensive to
change, and where does it do work it need not do. It was not a bug hunt; the correctness review of
2026-12-03 came first and its fixes are merged.

Six reviewers each read one area in full: transport and protocol, state and model, screens,
components, the Live Activity and its Swift, and the tests and tooling. Every finding below was
then checked against the code. The plan that follows from it is
`docs/superpowers/plans/2026-12-16-mobile-maintainability.md`.

The verdict: the code is careful and its foundations are sound. There are no import cycles, no
`any` in app source, no colour outside the theme, and every dependency is pinned. Time, sockets,
randomness and the keychain are injected, so 70 of 73 test files never sleep. The performance
work the README describes is real. What costs money now is shape, not correctness:

- Three classes and seven screen components each do several jobs, so a small change means reading
  hundreds of lines and a test file of over a thousand.
- The same rule is written out in several places, and some copies have already drifted.
- Test support has no fence around it, the wall-clock budgets fail under load, and lint warnings
  never fail the build.
- A handful of hot paths repeat work: the settings file is read and validated again at 15 call
  sites, and a finished reply is parsed twice.

Nothing here needs a rewrite. Each item is a behaviour-preserving step that the existing tests
guard.

### Measurements

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | clean, 2.6 s |
| `npx expo lint` | 0 errors, 0 warnings, 5.7 s |
| `npx jest`, cold cache | 73 files, 1,905 tests, all pass, 48 s |
| `npx jest`, warm cache | 29 s; 2 failures, both wall-clock budgets in `src/perf.test.ts` |
| Import cycles (value imports) | none |
| `any` in app source | 0 |
| Lint suppressions | 4 |

Measured on a 10-core Mac with Node 25.9. The two failures pass when the file runs alone.

| Largest units | Lines | Shape |
| --- | --- | --- |
| `Fleet` (`src/fleet/fleet.ts`) | 700 | 29 fields, 34 methods |
| `HubClient` (`src/client/HubClient.ts`) | 658 | 39 fields, 30 methods |
| `LiveActivity` (`src/activity.ts`) | 562 | 36 fields, 25 methods |
| `Changes` (`app/changes.tsx`) | 463 | 46 hook calls, 16 state or ref cells |
| `Inbox` (`app/index.tsx`) | 307 | 46 hook calls |
| `createOctetStore` (`src/store/core.ts`) | 304 | one closure |
| `Session` (`app/session/[id].tsx`) | 254 | 43 hook calls |

## Keep as is

These are right, and a clean-up should not touch them.

- **Injected seams.** `factory`, `now`, `schedule` and `random` on `HubClient`; `FleetOptions`;
  `LiveApi` with `FakeLive`. They are why the suite is hermetic.
- **Structural sharing in the reducers.** `TranscriptDraft`'s copy-on-first-write, `reconcile`'s
  row identity, `sameItems`. The performance budgets rest on it; do not swap in immer.
- **One coalescer, one `set` per 50 ms, per-batch rollback** (`src/coalesce.ts`,
  `src/store/core.ts:373-389`).
- **Cleaning at the boundary.** `src/model/text.ts`, the strict link parser, the `Missing` compile
  check in `src/model/enums.ts`, and `RequestBody` derived from the generated `FromPhone`.
- **The pure modules and their shared fixtures.** `src/activityModel.ts` is held to the hub by
  `activity-scenarios.json`; `src/start.ts` already keeps the start flow out of the screens. Both
  are the model for the splits proposed below.
- **The Markdown parser and its caches**, the row comparators, `sizedStyles`, the drawer's
  native-driver animation, and the widget's cost model (a timer text, one bounded App Group write).
- **`openSession`** (`src/navigation.ts:43-59`): one place decides dismiss, replace or push.
- **The crypto bench in release builds.** The device pass uses it. Only its folder name is wrong.

## Findings

Each finding has an id the plan refers to. Effort is S (hours), M (a day or two) or L (several
days).

### A. Units with more than one job (single responsibility)

**A1. `HubClient` is six units in one class.** `src/client/HubClient.ts:216-257` holds the
connection run and backoff, the keepalive (`:594-629`), request bookkeeping (`:421-449`),
subscriptions with five maps (`:455-484`, `:742-803`), batching (`:820-856`) and pairing
(`:318-377`). Pairing is a second connection state machine with its own socket and timers; `Fleet`
builds a whole client only to call `.pair()` (`src/fleet/fleet.ts:333`) and then builds another
(`:378`). Twenty-six modules import from this file, most of them for its types (`Refusal`,
`RequestBody`, `BatchItem`, `HubState`, `Socket`) and not for the class. The test file is 1,586
lines, and its describe blocks already follow these six units. Effort L in all; pairing alone is
S.

**A2. `Fleet` does six jobs, and one pairing attempt is five loose fields.**
`src/fleet/fleet.ts` holds boot and the legacy migration (`:200-269`), pairing (`:317-418`),
unpairing (`:443-518`), push registration (`:537-614`, with its other half in
`src/fleet/macLink.ts:184-252`), outside-name resolution (`:620-676`) and background sends
(`:686-734`). The pairing state is `pairing`, `cancelled`, `saving`, `pairingId` and `replaced`
(`:114-126`), reset together in a `finally` (`:387-393`) and read from two other methods (`:477`,
`:512`). Every pairing change is written twice, to memory and then to disk (`:360` and `:370`,
`:426` and `:429`, `:502` and `:504`). Effort L in all, S to M per step.

**A3. `LiveActivity` mixes policy with I/O.** `src/activity.ts:101-662` has 26 mutable fields.
`step()` (`:397-450`) decides start, update or end and performs it in the same function, so the
rule is testable only through a real `Fleet`, fake sockets and a fake clock. Six parallel maps
track registration (`:140-150`). The two "turn off" paths repeat the same reset (`:283-293`,
`:307-318`). `IslandDenies` was already split out this way and is the pattern. Effort M to L.

**A4. The store's batch reducer is a 118-line closure, and the store imports UI modules.**
`applyBatches` (`src/store/core.ts:282-399`) has a nested `step` that mutates five outer
variables. `reset` calls `clearParsed` (the Markdown cache) and `hideToastOf` (`:178`, `:180`), so
every `createOctetStore()` in a test clears a global cache. The initial state is written out twice
(`:162-173`, `:182-195`); a field missed in the second leaks across an unpair. Effort M.

**A5. Screens hold state machines.**

- `app/changes.tsx:160-356` is about 200 lines of listing and diff-queue logic with ten refs. It
  matches the hub's own sentence (`"This folder isn't a git repository"`, `:40`, `:312`) and tests
  `error.code === "busy"` (`:233`). The retry and two-at-a-time rules are testable only through
  the router rig.
- `app/index.tsx:102-189` is Allow all: a ledger, four refs and the drop-counting rule that stops
  a batch approval after a link dropped. It is the most security-relevant logic in the app and has
  no test of its own. `:228-287` is pull to refresh, which calls `client.retry()` and
  `client.onBatch` directly and carries a lint suppression (`:278`).
- `app/pair.tsx:49-163` holds the pairing flow (six state fields, three refs), and
  `NotificationsStep` (`:334-390`) is a second screen in the same file.
- `app/_layout.tsx:87-158` routes notification taps and approve links through two parallel
  pipelines: two pending slots, two listeners with the same gate, and refs used before they are
  declared (`:110` uses `links`, declared at `:123`). The shell also owns the Live Activity, the
  foreground state, the splash, the system UI and the drawer gate: nine effects.

Effort M each.

**A6. Four components do several jobs.**

- `src/components/PromptLine.tsx` (507 lines): reply focus, the mode cycle, history recall,
  deny-then-prompt, slash dispatch, and validation and send. `KeyBar` takes 22 props.
- `src/components/ConvoHeader.tsx` owns the Session info sheet and the End-session flow
  (`:156-186`, `:232-279`).
- `src/components/ModelModeMenu.tsx` holds catalog logic (`groupsOf`, `keyOfModel`, `:38-60`)
  that can only be tested through a render, and writes the same-model test twice (`:274`, `:393`).
- `src/components/Drawer.tsx` holds the rows, the slide state and `DrawerHost`.

Effort S to M each.

**A7. `OctetLiveModule.swift` mixes five jobs and three synchronisation schemes.** ActivityKit
calls, entries validation, token watching, the deny drain and background holds share one class,
guarded by an `NSLock` with manual unlocks (`:258-266`), a serial queue (`:85`) and the main queue
(`:384-408`). Task keys carry meaning in a string prefix (`:194`). Effort M, and it needs a
simulator build.

### B. The same thing written more than once (DRY)

**B1. The session screens copy one lifecycle three times.** "Watch while focused, skip if ended or
unlisted, unwatch only if the client is unchanged" is near line for line in `app/usage.tsx:80-94`
and `app/changes.tsx:141-154`, with a variant in `app/session/[id].tsx:85-101`. The comments say
"see the Conversation's". "The workspace outlives the row" is copied three times, the push-once
guard four times, and the route-parameter idiom three times. Effort M.

**B2. Screen chrome is rebuilt by hand.** The back handler is written five times
(`changes.tsx:380`, `usage.tsx:116`, `session/[id].tsx:150`, `new.tsx:220`, `pair.tsx:161`). The
header bar, the outlined "Try again" button (three copies) and the live-region status line (nine
copies) repeat too, and the copies drift: `height: 52` in `usage.tsx:156` against `minHeight: 52`
in `changes.tsx:457`. Effort M.

**B3. Five bottom sheets copy one Modal skeleton.** `CommandSheet.tsx` (twice), `CommitSheet.tsx`
(twice) and `ConvoHeader.tsx:233` share the same `root`, `scrim` and `sheet` styles and JSX. They
have drifted where it matters: the Session info sheet lacks `accessibilityViewIsModal`, and none
of the five has `onAccessibilityEscape`, which the menu and the drawer do. Effort M.

**B4. Theme styles are hand-wired per file.** `const DARK = makeStyles(dark)` appears 13 times and
`theme === light ? LIGHT : DARK` 22 times, beside two other strategies (a `useMemo` sheet inside
`changes.tsx` and `usage.tsx`, and static sheets with inline colour objects). Because Usage's
sheet lives in the parent, its memoised children take four style props each. A third palette would
mean editing every site. Effort M, mechanical.

**B5. Small helpers exist in several copies.**

- Three UTF-8 length counters (`src/client/frames.ts:15`, `src/components/send.ts:57`,
  `src/activityModel.ts:150`), and they disagree on a lone high surrogate.
- `isObj` six times; the one in `src/model/transcript.ts:103` admits arrays and the others do not.
- The timeout-as-cancel default five times (`HubClient.ts:142`, `coalesce.ts:42`,
  `store/feed.ts:27`, `fleet/fleet.ts:149`, `activity.ts:167`).
- "First of an event or a timeout, settled once" four times (`fleet.ts:659-675`, `:694-725`,
  `macLink.ts:142-156`, `:164-179`).
- The single-flight guard seven times in screens, the "latest value" ref eight times, and the iOS
  announce effect three times.

Effort S.

**B6. Closed sets and copy are restated.**

- The engine list is in `src/model/enums.ts:5` with a compile-time check, and again without it in
  `src/recent.ts:7` and `app/new.tsx:28`. A fifth engine that misses `recent.ts` compiles, and its
  recent sessions silently vanish. Both provider commits had to touch `recent.ts`.
- The plain mode list is in `PromptLine.tsx:51`, `ModelModeMenu.tsx:33` and `app/new.tsx:31`.
- Two prompt validators have different rules: `PromptLine.tsx:361` checks `fitsFrame`,
  `app/new.tsx:34-39` does not.
- "Can't reach your Mac" is a literal nine times; "Something went wrong. Try again." four times
  with different retry flags; `MAX_JOURNALS = 64` twice; the hub's clip marks twice.

Effort S.

**B7. The Live Activity's content state is declared in about ten places.** The five fields are
typed out in `modules/octet-live/index.ts` (twice), `src/OctetLiveModule.ts` (a hand copy),
`OctetLiveModule.swift` (a record and a field-by-field init), both `OctetActivityAttributes.swift`
files, `src/activity.ts:76` (`stateKey`) and the hub. Two of them fail silently: a field missing
from `stateKey` never triggers an update. Constants are retyped the same way: the App Group name
in six files, the deny key prefix four times, and the widget's 80 and 200 character clips are
pinned to nothing. This is what makes the deferred approval-id fix expensive. Effort M.

**B8. Test scaffolding is copied file to file.** `src/screenRig.tsx` exists, yet four test files
rebuild its `mount` by hand. `info()` is defined in 13 files, `flush` in 13, `requests` and
`lastReq` in five, and `TOKEN` in nine. The copies have drifted: the default phase is `idle` in
some and `running` in others. A change to `SessionInfo` or `FleetOptions` means editing 5 to 13
files. Effort M.

### C. Things the app does not need (YAGNI)

**C1. Dead and test-only surface on the client.**

- `onCursor` is passed only by a test (`HubClient.test.ts:41`), yet it costs a set insert per
  event and an allocation per session per flush (`HubClient.ts:707`, `:837`, `:849-855`).
- `HubClientOptions.hubKey` is stored and never read (`:88`, `:206`, `:262`).
- `garbageFrames`, `duplicateEvents` and `Cursors.size` are read only by tests.
- Ten exported constants are imported nowhere.

**C2. Dead surface in the store and the fleet.** `useSession`, `useFrontApproval`, `applyBatch`,
`Fleet.turnOffNotifications`, `MacLink.keys`, `KeyStore.load`, `linksOf` and `callIndexSize` have
no production caller. `useHub()` with no argument is never called; twelve sites pass a Mac, and
two screens rebuild `bestHub` by hand (`app/index.tsx:91`, `app/recent.tsx:168-174`).

**C3. Options nobody uses.**

- Fourteen constants are exported from route files (`app/changes.tsx:40-52` and others). Eleven
  are imported nowhere and three only by tests. Non-component exports also cost those files
  state-preserving Fast Refresh.
- `Card`'s `tone` and `fill`, and `Chip.disabled`, are passed only by a test.
- `DenyEvent.id?` and `TokenEvent.activity?` are optional, but the Swift always sends both.
- `sendInBackground` takes a list of Macs, and both callers pass exactly one.

Effort S for all of C. Each deletion is confirmed with a search first.

### D. Hard to extend, or depending the wrong way (open-closed, dependency inversion)

**D1. `request()` does not tie a command to its answer.** It returns
`AckFrame | RecentFrame | ChangesAnswer | DiffFrame` (`HubClient.ts:49`, `:421`), and `Send` erases
even that to `unknown` (`components/send.ts:12`). So every caller re-validates:
`app/changes.tsx:98-99`, `src/recent.ts:21-24`, `src/components/deskCommand.ts:20`. A per-command
special case sits in the transport (`:435`). A new command with its own answer needs edits in five
places. Effort M.

**D2. Frame validation has no exhaustiveness check.** `src/client/frames.ts:48-91` is a hand
`switch` behind `value as unknown as ToPhone`. `protocol.ts` is generated, so a frame added to
`ToPhone` compiles and is dropped at runtime by `default: return false`. Effort M.

**D3. Settings have no seam and no cache.** `loadSettings()` reads AsyncStorage, parses and
validates on every call (`src/persist.ts:155-158`), and `write()` reads again before each write
(`:179`). There are 15 call sites. Each consumer keeps its own mirror: `Fleet.savedName`,
`textSizeStore`, `LiveActivity.on` and the Settings screen's `saved`. One setting is listed four
times in `persist.ts`. See P1 for the cost. Effort M.

**D4. Lists that must name every field.** `reduceView` detects "nothing changed" with nineteen
hand-written comparisons (`src/model/session.ts:425-445`). A new field missing from that list
makes the reducer return the old view and drop the change, with no type error. Effort S.

**D5. A new case means many edits.** A new activity kind touches about ten places across Rust,
TypeScript and Swift, with the kind-to-pose map written three times. A new route touches the
stack list, a regex in `src/drawer.ts:34` and several string literals; `typedRoutes` is off, so a
typo compiles. Effort S to M.

**D6. Layering runs the wrong way in three places.**

- `src/components/send.ts` is logic, not a component, and 20 modules import it, among them
  `src/start.ts` and `src/approvals.ts`. Two screens import it only for `useAlive`.
- `src/model/` imports `utf8Length` from `src/client/frames.ts`, while `src/client/` imports from
  `src/model/text.ts`.
- `CommitSheet.tsx:93-114` reaches into the store, the transport and biometrics; its siblings
  take `send` as a prop.

Effort M, moves only.

**D7. Test support sits among app source with only a comment as its fence.** Six files say "Not
imported by the app". Nothing enforces it. `tsconfig.json` gives every file the `jest` and `node`
types, so `Buffer` or `jest` in app code would type-check; `src/client/fakes.ts` already uses
`Buffer`, which Hermes lacks. Effort S.

### E. Names and comments

**E1. "hub" means three things, and three files are called session.** `hub` is the `Fleet`
singleton (`useHubController`, `HubContext`, the barrel `src/hub.ts`), a link's state
(`useHub(mac)`), and the desktop process. `src/session.ts`, `src/sessions.ts` and
`src/model/session.ts` hold the Conversation's words, a row's words and the view reducer. `Tone`
is exported from two modules with different members. In `_layout.tsx`, `links` is a counter; in
`activity.ts`, `running` means "a step is in flight"; `mac` is a channel id in the widget's types
and a pairing id elsewhere. Both `src/hub.test.ts` and `src/fleet.test.ts` test `Fleet`. Effort M,
mechanical.

**E2. Comments and the README have gone stale.**

- `app/_layout.tsx:28`, `src/hub.ts:4` and `src/fleet/hooks.ts:1` say the shell provides
  `HubContext`. It renders no provider; only the test rig does.
- `src/theme.ts:53` says three type styles "stay for the screens not redrawn yet".
- The README says Settings has three cards; it has five, and "Encryption speed" is not mentioned.
- `native.test.ts:1` and the README say the Swift "can't be compiled on this machine". Whether
  that is still true should be checked: the project notes record a simulator build in October.
- `src/fleet.test.ts:1074` is `describe("fix round 1")`, named after a review round.

### F. Tests and tooling

**F1. Wall-clock budgets fail under the parallel run.** `src/perf.test.ts` asserts 100 ms and
1,000 ms budgets; in one of two full runs they measured 148 ms and 1,144 ms. Four other files
also assert wall time. The count-based assertions in `src/perf.scale.test.tsx` are steady and are
the model. Effort S to M.

**F2. Lint warnings never fail.** `"lint": "expo lint"` has no `--max-warnings`, and
`react-hooks/exhaustive-deps` is a warning. A missing hook dependency passes `make mobile-check`.
There are no warnings today, so the gate is free. `expo lint` also checks only `app` and `src`
unless told otherwise, so `modules/` and `contract/` are never linted; both are clean today.
Effort S.

**F3. The jest config is a hand copy of the preset, and has drifted.** `package.json:67-70` lacks
the preset's third pattern; `contract/jest.config.js` derives the same list instead. Effort S.

**F4. The source was split into modules; the tests were not.** `src/store.test.ts` (1,390 lines)
covers five modules through a barrel. Four screen test files hold 48 to 64 tests in one
`describe` and take 15 to 20 seconds each of a 29-second run. `src/convoHeader.test.tsx` spends
about half its 9 seconds in real 450 ms sleeps. `cryptoBench.test.ts` runs 100 handshakes and
8 MiB to assert a number above zero. Effort M.

**F5. The Swift is guarded by 157 assertions on its source text, and nothing compiles it.** Many
pin spacing or occurrence counts (`native.test.ts:289-290`, `:257`), so an honest refactor fails
them and wrong code that looks similar passes. No script, make target or CI step type-checks the
Swift. Effort M to L.

**F6. Tests wait by counting microtasks.** `settle` is 30 or 60 `await Promise.resolve()` in three
files, with about 200 calls. One more `await` in a production promise chain fails tests for no
behavioural reason. Mock defaults are re-armed in eight files. Effort S.

**F7. There is no coverage report**, so nobody can see which modules are reached only through
screens. Effort S.

## Performance

The README's budgets hold. These are what is left, most useful first. Items marked "measure
first" are reasoned from the code and need a number from a phone before any work.

**P1. Settings are read from storage again and again.** With four Macs and notifications on, each
return to the foreground does eight storage round trips, each with a parse and a validation
(`src/fleet/macLink.ts:206`, `:213`). Allow awaits a read between the tap and Face ID
(`src/approvals.ts:183`, `:238`). The Settings screen draws an empty view until its read resolves
(`app/settings.tsx:57-63`, `:151`). The saved text size is read only when the first Conversation
mounts (`app/session/[id].tsx:109`), so that transcript draws at 13 points and then lays out again
if 12 or 14 was saved. One in-memory copy fixes all four.

**P2. Finishing a reply parses all of it again and remounts every block.** When `streaming` flips,
`Markdown.tsx:127` calls `doneBlocks(text)`, which parses from scratch (`blocks.ts:68`) and
discards the stream's kept head. The JSX also changes shape at that moment, from two `<Blocks>` to
one (`Markdown.tsx:131-139`), so React unmounts and mounts up to 400 block views. For a 197 KB
reply the parse alone took 21 ms in Node. It happens once per reply, at the moment the user starts
reading.

**P3. Changes rebuilds every diff row on each tap.** `app/changes.tsx:388-407` builds a row and a
`JSON.stringify` key for every line of every open diff whenever any file is toggled or any diff
arrives. A diff is at most 2,000 lines, so three open diffs cost about 6,000 keys per tap and a
redraw of every visible row.

**P4. The key bar redraws on every keystroke.** `submit` lists `text` in its dependencies
(`PromptLine.tsx:378`) and is passed to the memoised `KeyBar` (`:501`). A ref of the text already
exists (`:315-318`).

**P5. The closed drawer does work on every commit.** `Drawer()` calls `useSessions()` and about
fifteen more hooks before `return null` (`Drawer.tsx:187-329`).

**P6. The Inbox holds subscriptions it does not need.** `usePathname()` (`app/index.tsx:62`)
redraws the hidden Inbox on every navigation, and `useMacs()` (`:69`) feeds values that `names`
and `ready` already give.

**P7. A plain Markdown span costs a nested text node** and a style array (`Markdown.tsx:52-56`),
and a tight list redraws every item per chunk.

**P8. Measure first: handshake crypto runs before dialling.** `secureSocketFactory` computes the
first Noise message, three X25519 multiplications in JavaScript, synchronously in the factory
(`secureSocket.ts:50`), on every attempt, for every Mac in one tick at launch and at each
foreground. With no network each backoff attempt pays it for a socket that never opens. Settings ›
Encryption speed gives the per-handshake mean on a phone.

**P9. Measure first: importing `x25519` evaluates noble's whole ed25519 entry**
(`noise.ts:21`), which builds several curve objects at module scope. There is no Metro config and
no tree shaking. `npm run export:check` and a start-up trace would size it.

**P10. Measure first: session keys are added, checked and split again.** `keyFrames` copies every
row of every sessions frame (`store/feed.ts:47-61`), `ownFrames` walks them again
(`store/core.ts:111-129`), and only the last list of a batch is used (`:314`). At the scale
test's load that is about 2,400 row copies per commit, two thirds discarded. The commit still
averages about 4 ms.

**P11. Small per-event allocations.** Two `indexOf` scans and an object per event in
`cursors.ts:37-49`, a map iterator per event in `isSettling` (`HubClient.ts:770`), an array copy
in `coalesce.ts:104`, and a nonce per message in `noise.ts:364`. The gain is small next to the
cipher and JSON. Worth doing only while the client is being split (A1).

**P12. The Live Activity computes its lead up to three times per commit**
(`activity.ts:353`, `:365`, `activityModel.ts:113`), and row reconcile builds a `Set` per row
(`store/rows.ts:58-65`). Both are inside the 4 ms budget. The generic key walk in `sameSession`
is worth keeping: it compares a new field without being told about it.

**P13. The test suite.** A warm run is 29 s. About 4.5 s is real sleeps in one file, and CI pays
the cold transform cache (about 19 s more) on every run.

## Bugs noticed in passing

None is severe. They are listed so they are not lost; the plan fixes those marked with a task.

1. **A background Deny the Mac refuses is held and sent again.** `Fleet.sendInBackground` maps any
   rejection to "not acked" (`fleet.ts:718-721`), and `activityDeny.ts:134-138` then holds it. The
   foreground path holds only `unsent`. Result: one redundant `answer`. (Plan task 17.)
2. **A background hold is not released on the switch-off path.** `attach()` returns at
   `activity.ts:227-231` without `handOverSettled()`; the native 10-second limit releases it.
   (Plan task 18.)
3. **A key can be orphaned at load.** `fleet.ts:240-243` deletes a dropped pairing's key with the
   error swallowed and does not add the id to `forget`, so a failed delete is never retried.
   (Plan task 17.)
4. **`utf8Length` under-counts a lone high surrogate.** `"\ud800中"` is 6 bytes; `frames.ts:21-23`
   says 4. It feeds the `MAX_MESSAGE` check. Only malformed text triggers it. (Plan task 4.)
5. **New session validates less than the prompt line.** `app/new.tsx:34-39` has no `fitsFrame`
   check, so an over-large escaped prompt is refused only after the session has started. (Plan
   task 5.)
6. **The `hello` send is not guarded** (`HubClient.ts:523`), while the same send in `pair()` is
   (`:352-356`). The link recovers through the socket's close. (Plan task 14.)
7. **`MACS_FULL = "4 Macs is the most"`** (`app/settings.tsx:25`) hard-codes `MAX_MACS`. (Plan
   task 6.)
8. **Rename's Save probably needs two taps.** `app/settings.tsx:169` is a `ScrollView` without
   `keyboardShouldPersistTaps`, and the rename field takes focus. Not run on a device.
9. **Three type styles are not monospace** (`theme.ts:58-60`) and have 27 uses, three inside the
   transcript. The README says one monospace face. Whether that is intended is the owner's call.

## Not verified

- Hermes timings for P2, P3, P7 and P8. The figures above are from Node.
- Whether expo-router evaluates every route module at start-up. If so, `expo-camera` and the
  crypto bench load before first paint.
- Whether the Swift has been compiled since its comments were written, and whether
  `pushTokenUpdates` finishes when an activity ends (a possible task leak, `OctetLiveModule.swift`
  `:220`, `:236-239`).
- Whether the pre-keys migration (`persist.ts:15-18`, `fleet.ts:216`, `:253-269`) can go. That
  depends on whether any installed build predates keys.
- CI durations. No network was used.

## Considered and not proposed

- **A settings store injected into `Fleet`.** A module-level cache in `persist.ts` gives the same
  saving with a tenth of the change, and matches the singletons the app already has.
- **A separate jest project for pure tests.** The 23 fastest files cost 5.7 s of 223 s of worker
  time.
- **Replacing `sameSession`'s key walk with a constant list.** It would trade a guard that
  follows new fields for speed nobody has measured.
- **Removing `react-dom`.** It is an optional peer of expo-router; whether `expo-doctor` minds is
  not checked.
- **Replacing `react-native-svg` with images for the mascot.** Crispness needs a device.
- **React Compiler.** It would remove most hand-written `useCallback`, but it changes how every
  component is built; that is its own decision.
