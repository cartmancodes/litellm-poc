# Phone App Binary Defects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan stream by stream. Every defect follows superpowers:systematic-debugging (root cause before any fix) and superpowers:test-driven-development (a failing test before the fix). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the defects the 2026-12-25 end-to-end evaluation of the iPhone app binary found: five Important ones, the one latency regression of the performance pass, and the Minor ones that are plain bugs.

**Architecture:** Five independent streams, one branch and one worktree each, merged one at a time into `fix/mobile-e2e-defects`. Four run together (NEW, LISTS, STREAM, MISC); the fifth (A11Y) starts after they merge, because it touches the same screens' styles. Each defect is root cause first, then a failing test, then the smallest change that passes it. Defects that only show in the built app are also checked on the simulator with a trial app.

**Tech Stack:** Expo 57 / React Native 0.86 / TypeScript (`apps/mobile`), jest; Rust workspace (`crates/`); Swift widget (`apps/mobile/targets/octet-live`).

**Spec:** the evaluation's reports, git-ignored in the main checkout: `/Users/shubhojeet/Projects/LocalCode/.superpowers/e2e-2026-12-24-mobile/{conversation,system,pairing-link,real-vendors,codex-rerun,long-sessions,perf}.md`. Each defect below names its report and id; the report holds the steps, the evidence and the code pointers. Results page: https://claude.ai/artifact/VUJFEf9LhFRPSFdcE7WAhz

## Global Constraints

- Base: master `5054a76`. Integration branch `fix/mobile-e2e-defects` (worktree `/Users/shubhojeet/Projects/octet-wt/defects`). Master is never committed to, reverted or force-pushed. Nothing is pushed without the owner's word.
- One commit per defect, subject in the repository's style: an area prefix and a sentence that says what is now true (`App: the Changes list is drawn after a trip to the background`). Every commit ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Mobile: never run `npm ci`, `npm install` or `expo install`; never change `package.json` dependencies or `package-lock.json`; never run `expo prebuild` or `pod install` inside a worktree. A worktree's `node_modules` is an APFS clone of the main checkout's.
- Mobile gate, from `apps/mobile`: `npm run typecheck`, `npm run lint`, `npm test`, and when the wire or the store's feed is touched `npm run contract` and `npm run perf`. Baseline on `5054a76`: 133 suites, 2,682 passed, 12 skipped.
- Rust: `cargo` is not on PATH; use `scripts/rust-env.sh cargo …` from the worktree root. Gate for a Rust change: `make rust-check`.
- Swift: `npm run swift:check` from `apps/mobile`.
- Load-sensitive tests (rerun alone before calling one a regression): `apps/mobile` `perf.scale.test.tsx`, `src/perf.test.ts`; `octet-hub` `git::tests::a_child_forked_as_the_call_drops_dies_too`.
- Comments and UI copy in the code's own plain register; no new dependency; no refactor beyond what a fix needs.
- Both platforms: a fix in shared TypeScript must not break Android (`npm test` runs an Android project over `src/ui`, `src/hooks`, `src/screens`).
- A defect whose root cause turns out to be a design decision, or whose fix would need a new dependency, a protocol break or a real phone to verify, is not forced: write the finding and stop on that defect.

## Review Focus

- A first prompt sent while the vendor never connects (it must not wait for ever or vanish).
- Two approvals arriving in one burst, and an approval behind a 100-a-second stream (the latency fix must keep one commit per 50 ms for ordinary records).
- A streaming block with no line break at all (one 80 KB line), and one made only of a code fence.
- A list whose data changes while the app is in the background.
- The largest accessibility text size together with a 40-character Mac name.

---

## Out of scope (with the reason)

- Markdown tables drawn as pipes; a resumed session's old turns: features, not defects.
- Codex ask mode asking approval for every command; the "gpt-5.6-terra not in Codex's model list" notice: vendor behaviour and catalogue data, the owner's call.
- The blank app icon: needs artwork. The `UIScene` launch fault: Expo's generated app delegate.
- Memory 130 MB above the start two minutes after a workout: the long run shows a plateau, not a leak.

### Task 1: NEW — the New session flow

**Branch / worktree:** `fix/defects-new` at `/Users/shubhojeet/Projects/octet-wt/defects-new`
**Files (likely):** `apps/mobile/app/new.tsx`, `apps/mobile/src/start.ts`, `apps/mobile/src/components/NewChips.tsx`, `apps/mobile/src/recent.ts`, `apps/mobile/src/store/core.ts`, `apps/mobile/src/persist.ts`, `crates/octet-tui/src/{input,bridge,registry}.rs`, `crates/octet-hub`

- [ ] **N1 (Important): the first prompt of a New session is delivered however late the vendor connects.** `codex-rerun.md` Part B (12 of 12 refused at 1 to 8 s), `real-vendors.md` D1. Required: the prompt runs once the session can take a turn; while it waits the phone says so; if the vendor does not connect within a stated bound the text is back in the field with a message; nothing is sent twice. The desk's own refusal of a typed turn while connecting stays as it is. Prefer the fix on the phone (it knows this is a first prompt); change the terminal or hub only if the phone cannot see when a session is ready, and then additively (an older phone or hub must still work).
- [ ] **N2 (Important, part of N1's loss): an unsent prompt survives the app being closed.** `codex-rerun.md` B6. Required: text in a session's prompt field (a draft) is there again after the app is terminated and relaunched; it is dropped when sent or when the session ends. Bounded storage.
- [ ] **N3: the phone shows a connecting session as connecting.** `codex-rerun.md` minors (IDLE, "awaiting model metadata", then "provider default · unconfirmed").
- [ ] **N4: New session lets the user pick the model, not only the engine.** `real-vendors.md` D2 (`new.tsx:120`).
- [ ] **N5: the Folder chip offers the workspaces of `hub.json`.** `conversation.md` D2 (`src/recent.ts` `workspaceChoices`).

### Task 2: LISTS — lists that draw in the wrong place

**Branch / worktree:** `fix/defects-lists` at `/Users/shubhojeet/Projects/octet-wt/defects-lists`
**Files (likely):** `apps/mobile/app/index.tsx`, `apps/mobile/src/components/{Drawer,DrawerRows,InboxCard}.tsx`, `apps/mobile/app/changes.tsx`, `apps/mobile/src/changes*.ts`

- [ ] **L1 (Important): a card that arrives in the Inbox is drawn in the list, never above it.** `conversation.md` D1 (4 of 4 on merged; shots `c2-three-s.png`, `c2-three-after-drag-s.png`). Required: with N cards counted in the header and in "Allow all N once", N cards are reachable on screen; no blank gap when a card leaves. The same in the drawer's list.
- [ ] **L2 (Important): the Changes list is drawn after a trip to the background.** `system.md` D1 / check 21 (rows at y ≈ 1,000,000; pull to refresh does not help).
- Both need the built app to reproduce and to prove fixed (jest's FlashList mock does not lay out). Reproduce first on a trial app, find why, then pin as much as jest can pin.

### Task 3: STREAM — the transcript while streaming, and the approval's 50 ms

**Branch / worktree:** `fix/defects-stream` at `/Users/shubhojeet/Projects/octet-wt/defects-stream`
**Files (likely):** `apps/mobile/src/model/transcript.ts`, `apps/mobile/src/markdown/*`, `apps/mobile/src/components/TranscriptRow.tsx`, `apps/mobile/src/coalesce.ts`, `apps/mobile/src/fleet/fleet.ts`, `apps/mobile/src/client/HubClient.ts`

- [ ] **S1 (Important): a reply streamed as one long block costs about what the same text in short blocks costs.** `long-sessions.md` D1, `perf.md` Table E (0.75 to 1.3 Mac cores, 350 to 550 MB, rising with the block; paragraphed text at the same rate: 18 %, 225 MB). Required on the simulator, `rig.sh feed … RATE=10 KIND=text` for 8 minutes with the conversation open: mean app CPU at most 2× the paragraphed figure measured the same way, median footprint at most 1.5×, and every chunk still on the phone. A jest test pins the mechanism (what is drawn again per update is bounded, whatever the block's length).
- [ ] **S2: the approval that follows another record does not wait for the 50 ms mark.** `perf.md` D1 (+25, +28, +49 ms against base). Read `coalesce.ts` and `fleet.ts` `batchMs: 0` first; the performance pass's aim (a frame waits in one window, not two; ordinary records commit at most once per 50 ms) must hold. Required: a test that fails on `5054a76` for "started, then approval 5 ms later" and passes after; `perf.scale.test.tsx` and `fleet.batch.test.ts` still pass.
- [ ] **S3: the top of a transcript that lost its older entries says so.** `long-sessions.md` D2 (`MAX_ENTRIES`, `transcript.ts:71`, trimmed near line 428). Copy in the style of `earlierBlocks` in `markdown/Markdown.tsx`.
- [ ] **S4: the "earlier blocks" notice counts every block that was cut.** `conversation.md` D3 ("1325" for 2,600; the 64 KiB trim happens before the count).

### Task 4: MISC — small defects outside those areas

**Branch / worktree:** `fix/defects-misc` at `/Users/shubhojeet/Projects/octet-wt/defects-misc`
**Files (likely):** `apps/mobile/src/components/{CommitSheet,ApprovalToasts}.tsx`, `apps/mobile/src/model/summary.ts`, `apps/mobile/src/pairing.ts`, `apps/mobile/app/+native-intent.ts`, `apps/mobile/app/_layout.tsx`, `crates/octet-hub`, `apps/mobile/targets/octet-live`

- [ ] **M1: the commit message prefill is not cut mid-word, and the commit sheet does not keep an old refusal.** `conversation.md` observations.
- [ ] **M2: no toast for the session whose Changes screen is open.** `conversation.md` observations.
- [ ] **M3: a denied tool is summarised as denied, not failed.** `real-vendors.md` D3, `codex-rerun.md` ("Wrote 1 file, 1 failed", "Ran 1 command, 1 failed").
- [ ] **M4: an unknown `octet://` link lands on the Inbox (or the Pair screen when unpaired), not the router's "Unmatched Route" page.** `system.md` D5.
- [ ] **M5: an aged pairing link says it expired.** `pairing-link.md` D1.
- [ ] **M6: the hub's audit says when a prompt was refused.** `codex-rerun.md` minors. Additive audit change only.
- [ ] **M7: the Live Activity's done mark is not read out as "Selected".** `system.md` D8.
- [ ] **M8 (investigate): when does a Live Activity end after a take-over?** `system.md` D10, medium confidence. Find the rule in the code and the README; fix only if the code contradicts the stated rule, otherwise report.

### Task 5: A11Y — text size, layout and accessibility (after Tasks 1 to 4 merge)

**Branch / worktree:** `fix/defects-a11y` at `/Users/shubhojeet/Projects/octet-wt/defects-a11y`, cut from the integration branch after the merges
**Files (likely):** `apps/mobile/src/ui/*`, `apps/mobile/src/sizedStyles.ts`, screens under `apps/mobile/app/`, `apps/mobile/src/components/*`

- [ ] **A1 (Important): every screen is usable at the largest accessibility text size.** `system.md` D2 / check 15 (shots `s-accessibility-extra-extra-extra-large-*.png`). Required: no text drawn over other text, no control cut off or unreachable, on Pair, Inbox, drawer, Conversation, Usage, Changes, Settings and New; rows wrap or scroll.
- [ ] **A2: text is laid out again after a live text-size change.** `system.md` D3.
- [ ] **A3: "Open PR on the desk" is whole at extra-large.** `system.md` D4.
- [ ] **A4: the keyboard does not cover the drawer's Settings row.** `system.md` D6.
- [ ] **A5: a disabled Notify switch says disabled to accessibility and can be seen in light mode.** `system.md` D7.
- [ ] **A6: a long Mac name does not squeeze the session name off an Inbox card.** `pairing-link.md` D2.
- [ ] **A7: a right-to-left Mac name keeps its status dot before the name.** `pairing-link.md` D3 (the monospace font's Arabic shaping is out of scope if it needs a font).

### Task 6: Whole-branch review and gates

- [ ] `npm run typecheck`, `npm run lint`, `npm test`, `npm run contract`, `npm run perf`, `npm run swift:check`, `make rust-check` on the integration branch.
- [ ] One review of the whole branch against this plan; one fix wave.

### Task 7: The built app, checked again

- [ ] A Release simulator build of the integration branch (full `xcodebuild` if Swift changed; guide `guide-build.md`).
- [ ] Each fixed defect's original check rerun on that build with the evaluation's rig (`guide-rig.md`), and the evaluation's other checks for the touched screens as a regression pass. A defect not proven fixed on the build is reported as such.
