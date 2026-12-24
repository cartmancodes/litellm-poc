# Performance and Latency Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the latency and waste the 2026-12-24 review measured in the journal, the phone path, the phone app and the terminal interface, without changing what a user sees except that it arrives sooner.

**Architecture:** Four independent streams, one branch and one worktree each, merged one at a time into `perf/cli-and-mobile`: CORE (journal, engine, headless), TUI (terminal interface), HUB (hub, relay, bridge) and MOBILE (phone app). Every task is a failing test or measurement first, then the smallest change that passes it.

**Tech Stack:** Rust 1.98 workspace (tokio, serde_json, ratatui, tungstenite), Expo 57 / React Native 0.86 / TypeScript 6 / zustand 5 / jest 29.

**Spec:** `docs/reviews/2026-12-24-performance-latency-review.md` (decisions), with each finding's full row, evidence and measuring scripts in `.superpowers/perf-2026-12-24/<report>.md` and `.superpowers/perf-2026-12-24/bench/<report>/` of the main checkout (`/Users/shubhojeet/Projects/LocalCode`; git-ignored, so read it there by absolute path).

## Global Constraints

- `cargo` is not on PATH: run `scripts/rust-env.sh cargo …` from the repo root. The gate is `make rust-check` (fmt, clippy with `-D warnings`, tests, docs).
- Mobile: never run `npm ci` or `npm install`, and never change `node_modules` or `package-lock.json`. The checks are `npm run typecheck`, `npm run lint`, `npm test`, `npm run contract`, `npm run perf`, all from `apps/mobile`.
- A stream edits only its own paths (named per stream below). A change it needs elsewhere is reported, not made.
- Behaviour a user or a client can see stays the same unless the task says otherwise: event order, journal record order, what each record means, wire formats between hub, relay and phone (additive lines only), and every existing test's intent. A test that counts records or frames may be updated when the task changes that count on purpose; say so in the report.
- Journal before delivery stays: an event reaches a consumer only after its record is written. No task writes text behind the display.
- The journal's write bound stays: `a_journal_write_that_hangs_stops_the_session_within_one_write_limit` must pass unchanged.
- `#![forbid(unsafe_code)]` stays wherever it is today.
- No new timers or polling loops. No new dependency unless the task names it.
- Never edit any vendor's config or home (`~/.claude`, `~/.codex/config.toml`, `~/.gemini`, opencode's config). Tests use the fake vendor (`protocol-child`), not real vendors.
- Every task ends with a commit whose subject says what changed in the repository's style (`Area: what is now true`), ending with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- `CHANGELOG.md`: one entry per user-visible change under Unreleased, `### Changed` or `### Fixed`, in the file's existing voice. Docs that state the old behaviour (`docs/tui.md`, `docs/relay.md`, `docs/remote-control.md`, `docs/rust/*.md`) are corrected in the same task.
- Linux must keep building and passing: platform-specific code is behind `cfg`, with the Linux path unchanged unless the task says otherwise.

## Review Focus

- A reply that streams as one 3,000-delta burst and is then cancelled mid-burst: the journal holds every delta delivered, in order, and `stopped` comes after the last text.
- A text delta followed at once by a tool event in the same wake-up: the text record comes before the tool record, and the merged text is never joined across the tool.
- A journal write that fails halfway through a batch: no later record is delivered, the session stops as it does today, and the torn-record repair still runs.
- A hub older than the bridge (no nudge handling) and a bridge older than the hub (no nudges): both keep delivering transcript events within 100 ms as today.
- A phone whose `hello` is refused after it has already sent subscribes: nothing is shown as subscribed and the next connect starts clean.

---

## Stream CORE — branch `perf/core`

Paths: `crates/octet-store`, `crates/octet-core`, `crates/octet-engine`, `crates/octet-proc`, `crates/octet-gate`, `crates/octet-testkit`, `crates/octet` (headless modes), `docs`, `CHANGELOG.md`. Not `crates/octet-tui`, `crates/octet-hub`, `crates/octet-relay`, `apps/`.

Reports: `review-engine.md` (E1, E2, E3, E6), `measure-local.md` (ML-1, ML-2), `provider-antigravity.md` (AG-1), `provider-claude.md` (C2). Scripts: `bench/measure-local/` (`turns.py`, `queued_position.py`, `stream.py`, `fsync_cost.py`, `startup.py`) and `bench/review-engine/`.

### Task C1: durable records use an ordering barrier on Apple platforms (E3, ML-1)

**Files:** `crates/octet-store/src/lib.rs` (`write` at ~120-152, the directory sync at ~51-53 and ~85); any other `sync_data`/`sync_all` on a journal or its directory in `crates/octet-core/src`.

- [ ] Measure first: `bench/measure-local/turns.py` (text → `finished`, expect about 3.5–4.4 ms) and `queued_position.py` (8th queued prompt at about 27 ms) on a debug or release build of the branch. Record the numbers.
- [ ] One private helper decides how a journal file and its directory are made durable. On `cfg(target_vendor = "apple")` it issues `fcntl(F_BARRIERFSYNC)`; elsewhere it is `sync_data`/`sync_all` exactly as today.
- [ ] `octet-store` keeps `forbid(unsafe_code)`. Use a safe API if one of the workspace's existing dependencies offers the barrier (`rustix` 1.1.5 is in `Cargo.lock`; adding it as a direct dependency is allowed). If none does, put the single `fcntl` call behind a safe function in a crate that already allows unsafe, with a `// SAFETY:` comment. If neither is clean, fall back to a plain `fsync` through `rustix::fs::fsync` and say so in the report.
- [ ] The sync still runs off the async threads and its error still fails the append.
- [ ] Tests: the existing journal tests pass unchanged; add one that a durable append followed by a reopen reads back every record (the property that matters, on every platform).
- [ ] Measure again with the same scripts: text → `finished` under 1 ms median, the 8th queued prompt under 8 ms.
- [ ] Docs and changelog: wherever the journal's durability is described, say that on macOS a turn's end is now ordered on disk without forcing the drive's cache, so a power cut can lose the last records; an Octet or system crash cannot.

### Task C2: one journal write and one output write per wake-up; adjacent text merged (E1 part a, E2, ML-2)

**Files:** `crates/octet-core/src/lib.rs` (`pump`, ~131-211, and `record` ~233), `crates/octet-store/src/lib.rs` (an append that takes several records), `crates/octet/src/headless.rs` (`drive_rpc`/`write_out` ~595-604, `record` ~278), `crates/octet-testkit` (the fake's `delta-flood`/`delta-burst` scripts exist; add one only if a test needs it).

**Interfaces — Produces:** `Journal` gains one method that appends a batch of records with a single `write_all` + `flush`, numbering them in order, applying the limit and the torn-record repair once for the batch, and syncing once if any record is durable. `append` and `append_closing` keep their signatures.

- [ ] Failing test first, in `crates/octet/tests/headless.rs` style: a fake turn of 3,000 deltas sent in one burst yields a journal whose `text` records, joined with "", equal the full reply; whose `text` record count is under 300; and whose order against `tool`, `finished` and `stopped` records is unchanged. A second test: text, then a tool event, then text in one burst keeps three separate runs in that order.
- [ ] In `pump`: take everything already queued with `recv_many` (cap 64 events), merge each run of adjacent `Event::Text` into one event (cap 32 KiB per merged text; a longer run becomes several), write the batch with one journal call, then deliver the events in order. Nothing waits for more input: an event alone in the queue is written and delivered at once, as today.
- [ ] Only text is merged. Every other event keeps its own record. If another event kind carries deltas that consumers join the same way, name it in the report rather than merging it.
- [ ] Remove the double clone and double serialisation of each text on this path where the batch makes that possible without changing the record's bytes.
- [ ] In `drive_rpc`: write every ready event's line with one write and one flush per wake-up.
- [ ] The hang test named in Global Constraints passes unchanged; a failed batch write delivers nothing from that batch.
- [ ] Measure with `bench/measure-local/stream.py`: Octet CPU per 10,000 deltas (was 0.63 CPU-s) and journal records per 3,000-delta turn (was 3,004). Record both.
- [ ] Changelog: streamed text arriving in a burst is journaled and reported as fewer, larger `text` events.

### Task C3: ACP tool output is cut before it is joined and hashed (E6)

**Files:** `crates/octet-engine/src/live/acp.rs` (`content_text` ~589-597, `Shown::changed` ~125-132), the callers in `opencode.rs` (~1131-1140) and `antigravity.rs`.

- [ ] Failing test first: an ACP `tool_call_update` whose content is 6 MiB produces the same `tool` event as today (same visible detail, same "cut" marker), and a second identical update is still deduplicated.
- [ ] Join and hash at most `EVENT_BYTES` plus what the cut marker needs. The dedupe must cover exactly the text that is shown.
- [ ] Time one 6 MiB update before and after in the test (print it; no wall-clock assertion). If the saving is under 1 ms, drop the change and say so.

### Task C4: Antigravity reports a skills list only when it changed (AG-1)

**Files:** `crates/octet-engine/src/live/antigravity.rs` (`commands_listed` ~963-967), its tests.

- [ ] Failing test first: two identical `available_commands_update` frames yield one `Event::Skills`; a different list yields another.
- [ ] Compare against the last list emitted this session.

### Task C5: `protocol-gate --help` lists the scenarios (C2)

**Files:** `crates/octet-gate/src/bin/protocol-gate.rs` (`SCENARIOS` ~28 and argument parsing), `crates/octet-gate/tests/protocol_gate.rs`, `docs/rust/protocol-gate.md`.

- [ ] Failing test first: `protocol-gate --help` and `-h` exit 0 and print the usage line and every scenario name.
- [ ] Keep every existing flag's behaviour.

---

## Stream TUI — branch `perf/tui`

Paths: `crates/octet-tui` except `src/bridge.rs`, plus `docs/tui.md` and `CHANGELOG.md`. In `src/event_loop.rs` touch only the paint gate and `Loop::input`; the HUB stream adds one bridge call there.

Report: `review-tui.md` (T1–T4), `measure-local.md` (ML-5). Scripts: `bench/review-tui/` (`m4.py` streaming key latency, `m7b.py` large draft, `m6.py` `@` popup) and `bench/measure-local/tui.py`.

### Task U1: a typed key paints at once (T1, ML-5)

**Files:** `crates/octet-tui/src/event_loop.rs` (`FRAME_TIME` :28, paint gate :143-148, `Loop::input` ~:306, the turn-end arm :235-237).

- [ ] Failing test first, at the loop level if a seam exists (otherwise a PTY test in the crate's existing style): a key that arrives 5 ms after a paint is painted without waiting for `FRAME_TIME`; a vendor text event in the same position still waits.
- [ ] For `Input::Key` and `Input::Paste`, let the next paint skip the gate, the way the turn-end arm does. Vendor-driven frames keep the 33 ms cap.
- [ ] A held key or a large paste must not repaint more than once per input batch: confirm how inputs are batched and say what bounds the paint rate.
- [ ] Measure with `m4.py` and `tui.py` before and after (key echo while streaming, was 34 ms median; keys 20 ms apart, was 10.7–12.3 ms).

### Task U2: the draft's layout is computed only when it changes (T2)

**Files:** `crates/octet-tui/src/view.rs` (:85, :579-581), `crates/octet-tui/src/editor.rs` (`layout` :122-153 and the mutators).

- [ ] Failing test first: with a 60 KB draft, two frames with no edit between them lay the draft out once (count through a test-only counter, as `WRAPPED` does for the transcript).
- [ ] Cache the layout keyed on the draft's edit revision, the cursor and the width. Every mutator bumps the revision; a test proves a stale layout is never shown after each kind of edit (insert, delete, paste, history recall, clear, external-editor return).

### Task U3: a long last line is re-wrapped from its last row (T4)

**Files:** `crates/octet-tui/src/view/transcript.rs` (`Entry::rows` :157-163, `Tail` :141-151 and :349-357).

- [ ] Failing test first: extend `appending_rewraps_only_the_last_line` with a single 40 KB line appended in 200-byte steps; `WRAPPED` per append stays under 1 KiB.
- [ ] Record the byte offset where the last wrapped row starts and re-wrap from there, carrying the code-fence and style state that wrapping needs.
- [ ] A property-style test: for random texts and widths, appending in pieces gives the same rows as wrapping the whole text once (include wide characters, tabs, a fence opening or closing in the last row, and a width change between appends).

### Task U4: the `@` popup narrows its last result as the query grows (T3)

**Files:** `crates/octet-tui/src/files.rs` (`Index::rank` :58-82), `crates/octet-tui/src/input.rs` (`refresh_completion` :104), the `Completion` state.

- [ ] Failing test first: for a 50,000-path index, typing a query one character at a time scores each path at most once per character it still matches (count scored paths); the ranked result for every prefix equals what a fresh `rank` returns.
- [ ] When the new query extends the previous one, score only the previous match set. Any other change (deletion, a different query, a rebuilt index) ranks from the full index.

---

## Stream HUB — branch `perf/hub`

Paths: `crates/octet-hub`, `crates/octet-relay`, `crates/octet-tui/src/bridge.rs` and the one place in `crates/octet-tui/src/event_loop.rs` that hands vendor events to the bridge, `crates/octet-core/src/remote` if the bridge's line types live there, `docs/relay.md`, `docs/remote-control.md`, `CHANGELOG.md`. Not the rest of `crates/octet-tui`, not `apps/`.

Report: `review-hub-relay.md` (F1, F2, F3, F5). Scripts: `bench/review-hub-relay/` (`hubbench.py … latency|idle`, `relaymem.py`).

### Task H1: a relay socket keeps a small read buffer (F5)

**Files:** `crates/octet-relay/src/lib.rs` (:936-939 and any other `WebSocketConfig`), its tests.

- [ ] Measure first with `relaymem.py 1000` (was about 139 KiB per socket).
- [ ] Set `read_buffer_size` to 8 KiB on every WebSocket the relay accepts. A message at the relay's largest allowed size (66,560 bytes) still passes: add or keep a test that sends one each way.
- [ ] Measure again; record KiB per socket.

### Task H2: the bridge tells the hub when the journal grew (F1)

**Files:** `crates/octet-tui/src/bridge.rs` and its call site, `crates/octet-hub/src/sessions.rs` (`TAIL_EVERY` :62, `next` :841-857, `poll_tails` :912-962, line parsing ~:1385-1410), `crates/octet-hub/src/tail.rs`.

**Interfaces — Produces:** a new bridge line `{"v":1,"type":"wrote"}` from the interface to the hub, sent after vendor events have been journaled and handed to the interface. At most one is queued at a time.

- [ ] Failing test first, hub side: a session whose bridge sends `wrote` has a journal append delivered to a watcher without waiting for the timer (drive the hub's clock or assert well under `TAIL_EVERY`). A session whose bridge never sends `wrote` is still polled every 100 ms.
- [ ] Hub: on `wrote`, read that session's tails at once. Once a session's bridge has sent a `wrote`, its timer poll drops to once a second as a safety net; until then it stays at 100 ms.
- [ ] Bridge: send `wrote` once per batch of vendor events, never blocking the interface on the socket; if the socket is full, the pending nudge is enough.
- [ ] An older hub ignores the unknown line (confirm with the existing parsing and a test).
- [ ] Measure with `hubbench.py … latency` (was median 47 ms, p90 97 ms) and `… idle` with 20 sessions (was about 1.1 % of a core).

### Task H3: an approval push leaves when its window closes (F2)

**Files:** `crates/octet-hub/src/push.rs` (`WINDOW` :52, due check :434), `crates/octet-hub/src/server.rs` (`SWEEP_EVERY` :158, the `select!` ~:837-843, `tick` ~:1861-1867, `flush_push` ~:1963, `flush_activity` ~:1990).

- [ ] Failing test first, with the hub's existing push test seam (`OCTET_HUB_PUSH_URL` or the in-crate fake): an approval raised at t is pushed at t + 2 s, within 100 ms, and the Live Activity send is no later.
- [ ] Add a wake-up at the earliest open window's close, the way `relist_at` is handled. No new periodic timer; the 1 s sweep stays for what else it does.
- [ ] `an_approval_answered_inside_the_window_is_not_pushed` passes unchanged.

### Task H4: a silent phone link does not hold an approval push (F3)

**Files:** `crates/octet-hub/src/server.rs` (`in_front` :2355-2359, `PING_EVERY` :165, ~:2805-2812, disconnect path ~:2070-2075), `crates/octet-hub/src/push.rs` (:436-452), `crates/octet-hub/src/secure.rs` (:223-233).

- [ ] Failing test first: a connected fake phone stops reading without closing; an approval is raised; the push leaves within about 5 s of the window's close, not 20–40 s.
- [ ] When a push would be held only because that device has a connection, ping that connection at once; if no pong arrives within 3 s, treat the device as away for that push. A phone that answers keeps today's behaviour (no push while it is in front).
- [ ] No change to the regular 20 s ping. If this needs more than a new request kind on the connection task and a deadline in the push path, stop and report the design instead.

---

## Stream MOBILE — on `perf/cli-and-mobile` in the main checkout

Paths: `apps/mobile` only, plus `CHANGELOG.md` if the app's changes are listed there.

Report: `review-mobile.md` (M1, M2). Harnesses: `bench/review-mobile/tests/` (`pipeline.measure.ts`, `latency.measure.ts`).

### Task M1: subscribes follow `hello` without waiting for `welcome` (M1)

**Files:** `apps/mobile/src/client/HubClient.ts` (:370-380, :460-470), `apps/mobile/src/client/subscriptions.ts` (:58, :83-85), their tests, `apps/mobile/contract/`.

- [ ] Failing test first, beside `HubClient`'s tests: on open the client sends `hello` and then a `subscribe` for each wanted session before any `welcome` arrives, on a first connect and on a reconnect; a `request()` still waits for `welcome`.
- [ ] Split "the socket can carry a subscribe" from `ready()`. A subscribe sent before `welcome` is tracked exactly like one sent after it.
- [ ] A refused `hello` (the hub closes): nothing stays marked subscribed, and the next connect subscribes again. Test it.
- [ ] `npm run contract` passes against the real hub binary, including a case that subscribes before `welcome`. If the hub refuses that order, stop and report; do not change the hub.

### Task M2: one batch window between a frame and the store (M2)

**Files:** `apps/mobile/src/client/HubClient.ts` (:61, :546-554), `apps/mobile/src/fleet/fleet.ts` (:140), `apps/mobile/src/coalesce.ts`, their tests.

- [ ] Failing test first, from `latency.measure.ts`: with two computers streaming, an approval reaches the store in at most 50 ms (was median 76, max 100).
- [ ] `HubClientOptions` gains `batchMs` (default 50). The Fleet passes 0.
- [ ] `npm run perf` still shows at most one store commit per 50 ms.

---

## After the streams

- Merge CORE, TUI, HUB into `perf/cli-and-mobile` one at a time; `make rust-check` after each.
- Whole branch: `make rust-check`; Linux in Docker (clippy and tests); in `apps/mobile` typecheck, lint, test, contract, perf.
- Rerun the benchmarks (`bench/measure-local/run_all.sh`, the hub and relay scripts, the TUI scripts, the app's latency harness) and the real-provider gates where quota allows; put before/after numbers in the pull request.
