# Performance and latency review, 2026-12-24

Scope: the Octet CLI (terminal interface, headless modes, engine, journal),
the phone path (`octet hub`, the relay) and the phone app (`apps/mobile`), on
master `0c85d15`. Nine reviewers worked in parallel: four read the code
(terminal interface, engine, hub and relay, phone app), one benchmarked Octet
against the fake vendor, and four tested the real providers (Claude Code
2.1.289, Codex 0.154.0, Antigravity 1.5.21, opencode 1.18.25).

The machine was busy throughout (load average 3 to 36, most of it another
workload), so single timings are upper bounds. Each number below is a median
of repeated runs unless it says otherwise, and every before/after pair was
taken back to back.

## Verdict

Octet adds very little to any provider. No finding is critical. The time a
user waits for is the vendor's: model time, and the vendor CLI's own start
and exit. Octet's share is milliseconds, its memory stays at 5 to 7 MB over a
session, and it uses no CPU while idle.

What is worth fixing falls in four places:

1. **The journal.** Every turn's end waits for a full disk flush (about 4 ms
   on macOS), and every streamed text delta costs its own journal record,
   write and two thread hand-offs.
2. **The phone path.** The hub finds new transcript events by polling each
   journal every 100 ms; the relay keeps about 139 KiB per socket; an
   approval push leaves up to a second later than its window; a phone whose
   link died silently holds its own approval pushes back for 20 to 40 s.
3. **The phone app.** A session on screen waits one extra round trip through
   the relay on every connect before its replay starts.
4. **The terminal interface.** A key typed while a reply streams waits for
   the next 33 ms frame; a large draft, a long unbroken line and the `@`
   popup in a very large repository each cost more per frame or key than
   they need to.

## Real providers

| Provider | Protocol gate | Start to `ready` | Turn, median | Octet against the vendor's own CLI | Octet memory | Idle CPU |
|---|---|---|---|---|---|---|
| Claude | 11 passed, 6 unsupported (unchanged) | 0.29 s | haiku 0.69 s, sonnet 1.15 s | 2.38 s against 2.87 s for `claude -p`: no overhead | 5.7 to 6.0 MB | 0 |
| Codex | 12 passed, 5 unsupported | 0.16 s | terra 1.69 s, luna 2.19 s | 4.84 s against 6.22 s for `codex exec`: no overhead | 6.1 to 6.3 MB | 0 |
| Antigravity | 10 of 10 (the subagent scenario needed one rerun: the model did not call a subagent) | 2.7 to 3.0 s, all in `agy` (two network calls in series) | 2.69 s | no vendor mode to compare; Octet's share of each step is under 0.1 s | 5.1 to 5.3 MB | 0 |
| opencode (free models) | 10 of 10, and `simple` on a second model | 2.35 to 3.3 s, all in opencode (`initialize`, `session/new`) | 2.00 s | 8.2 s against 7.2 s for `opencode run` (low confidence; see E4) | 6.6 MB | 0 |

Not covered: opencode's 43 `openai/*` models (the OpenAI login is expired:
`Token refresh failed: 401`), Antigravity's tool-approval timing (the
account's quota ran out mid-run), and opencode's free quota also ran out
near the end of its run.

## Local benchmarks (fake vendor)

| Measure | Result |
|---|---|
| Start to `ready`, headless | 13 to 16 ms, about 8 ms of it two disk flushes before the vendor starts |
| Prompt to first text | 0.13 to 0.28 ms |
| Text to `finished` | 3.5 to 4.4 ms on every engine: the disk flush |
| 8 prompts queued at once | the 8th sees its first text at 27 ms: one flush per turn ahead of it. This is the "25 to 28 ms" seen in the 2026-12-19 run |
| 3,000 deltas in one reply | 63 µs of Octet CPU per delta over `--rpc`, 37 µs in the interface; 3,004 journal records and 495 KB for 300 KB of text |
| 1,500 turns, then 60 s idle | latency, memory and CPU flat |
| 50 tool outputs of 6 MiB | memory flat after the first (31 to 33 MB) |
| `quit` to exit | about 10 ms |
| Terminal interface | first frame at 44 to 55 ms; key echo 1.2 ms when keys are 80 ms apart, 10.7 to 12.3 ms at 20 ms apart; idle CPU 0.03 % |
| Phone app (`npm run perf`) | 25 of 25 pass; a streaming reply redraws one transcript row and one Markdown block per store commit, at most 20 commits a second |

## Findings and decisions

Severity is the reviewer's. "Fix" items are in the plan
(`docs/superpowers/plans/2026-12-24-perf-latency.md`); the rest are parked
with the reason.

### Engine, journal, headless

| ID | Severity | Finding | Decision |
|---|---|---|---|
| E3 / ML-1 | Important | `finished`, `stopped` and the journal header wait for `F_FULLFSYNC` (3.95 ms median, up to 12 ms under load), and the next queued prompt waits for `finished`. `crates/octet-store/src/lib.rs:148-150`, `crates/octet-core/src/lib.rs:172-178` | Fix: an ordering barrier (`F_BARRIERFSYNC`) on Apple platforms |
| E1 / E2 / ML-2 | Important | One journal record, one `write` and two blocking-pool hand-offs per text delta. `crates/octet-core/src/lib.rs:148-181`, `crates/octet-store/src/lib.rs:120-152`, `crates/octet/src/headless.rs:595-604` | Fix: batch per wake-up and merge adjacent text in a batch. Parked: writing text behind the display on a timer (it would relax journal-before-delivery) |
| E6 | Minor | An ACP tool update's whole output is joined and hashed to keep 32 KiB of it. `crates/octet-engine/src/live/acp.rs:589-597,125-132` | Fix |
| AG-1 | Minor | Antigravity re-emits an identical skills list on every `available_commands_update`. `crates/octet-engine/src/live/antigravity.rs:963-967` | Fix |
| C2 | Minor | `protocol-gate --help` prints "flag requires value" | Fix (found while testing) |
| E5 | Minor | A multi-megabyte frame costs 41 to 50 ms of CPU in serde_json's byte reader | Parked: the cheap fix does not help escaped output, the common case |
| E4 | Minor | Every opencode connect starts `opencode debug config` and `opencode debug skill` (1 to 2.6 CPU-seconds and about 330 MB each, for about a second). It may explain `--print` being about 1 s slower than `opencode run` | Parked: when those are read is a security rule (the ask guarantee), so the owner decides |
| ML-3 / ML-4 / ML-6 | Minor | Flushes before the vendor starts and before the first frame; about 6 ms of the exit unexplained | Mostly covered by the barrier change; the rest parked |

### Terminal interface

| ID | Severity | Finding | Decision |
|---|---|---|---|
| T1 / ML-5 | Minor | A key only marks the screen dirty, so its echo waits for the next 33 ms frame: 34 ms median while a reply streams against 13 to 22 ms idle. `crates/octet-tui/src/event_loop.rs:144,306` | Fix |
| T2 | Minor | The whole draft is laid out on every frame; a 60 KB draft doubles CPU while streaming. `crates/octet-tui/src/view.rs:85`, `editor.rs:122-153` | Fix |
| T4 | Minor | A long last line is re-wrapped from its start on every frame. `crates/octet-tui/src/view/transcript.rs:157-163` | Fix |
| T3 | Minor | The `@` popup scores up to 50,000 paths on every key (10 to 14 ms). `crates/octet-tui/src/files.rs:58-82` | Fix |
| T5 | Minor | Following a stream repaints almost the whole conversation box (about 100 KiB/s to the terminal) | Parked: the fix is a scroll-region redesign, and the effect on a phone link is unmeasured |

### Hub and relay

| ID | Severity | Finding | Decision |
|---|---|---|---|
| F5 | Important | Each relay WebSocket keeps about 139 KiB resident (tungstenite's 128 KiB read buffer): 2.7 GiB at the 20,000-socket ceiling. `crates/octet-relay/src/lib.rs:936-939` | Fix |
| F1 | Important | The hub polls every session's journal every 100 ms: transcript events reach the phone a median 47 ms late (p90 97 ms), and idle CPU grows with the number of sessions. `crates/octet-hub/src/sessions.rs:62,912-962` | Fix: the bridge nudges the hub after each write |
| F2 | Important | The 2 s approval-push window is only checked on a 1 s sweep, so a push leaves 2 to 3 s after the approval. `crates/octet-hub/src/push.rs:434`, `server.rs:158` | Fix (from the code; not measurable without a device) |
| F3 | Important | A phone whose link died without a close counts as in front for 20 to 40 s, and its approval pushes are held that long. `crates/octet-hub/src/server.rs:2355-2359,165` | Fix (from the code) |
| F6 | Important | A phone with no cursor is sent the session's whole history; past 4 MiB the relay paces it at 256 KiB/s | Parked: needs a protocol change and paging in the app. Sessions on this machine are small (largest 826 KB) |
| F4 / F7 / F8 | Minor | A dead relay link is noticed after 50 s; a relay splice is one loop; a fresh TLS set-up per phone connection | Parked |

### Phone app

| ID | Severity | Finding | Decision |
|---|---|---|---|
| M1 | Important | Subscribes wait for `welcome`, so every connect and every return to the foreground pays one extra round trip through the relay before a session's replay starts. `apps/mobile/src/client/HubClient.ts:370-380,460-470`, `subscriptions.ts:58,83-85` | Fix |
| M2 | Minor | Two 50 ms batch windows stack when two or more computers stream: an approval reaches the store in 76 ms median against 26 ms. `HubClient.ts:61,546-554`, `coalesce.ts:9` | Fix |
| M3 | Minor | One encrypted frame per journal record on replay | Parked with F6; the batching fix above already cuts records in bursts |
| M4 | Minor | The hidden Inbox re-renders at up to 4 Hz (about 0.2 ms each) | Parked: too small to matter |

Not performance, found on the way and parked: Antigravity's "quota reached"
text is shown as an ordinary completed reply (AG-2); Codex's "not in the
model list" notice appears for models Codex accepts.
