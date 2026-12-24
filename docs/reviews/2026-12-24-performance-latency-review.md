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

## Outcome (branch `perf/cli-and-mobile`)

The fixes marked "Fix" above were made in four streams (journal and
headless, terminal interface, hub and relay, phone app), each reviewed on its
own, then reviewed together. Unless a row says otherwise, each number below
is a median taken on release builds, with the build from before the branch
and the build from after it run back to back on the same machine (load
average 1.5 to 4.0). Rows marked "fix's own test" were measured once by the
person making the fix, on the test or harness named in the plan.

### Octet CLI and terminal interface (fake vendor)

| Measure | Before | After |
|---|---|---|
| A turn, prompt to `finished` | 3.9 to 4.0 ms | 0.33 to 0.37 ms (0.52 to 0.55 ms on the opencode and Antigravity fakes) |
| First text of the 8th of 8 prompts sent at once | 27 to 29 ms | 4.1 to 6.7 ms |
| A 3,000-delta reply: Octet CPU per 10,000 deltas | 0.59 to 0.62 s | 0.12 to 0.13 s |
| A 3,000-delta reply: journal records, wall time | 3,004 records, 76 to 77 ms | about 314 records, 13 to 14 ms |
| Start to `ready`, headless | 13.6 to 15.0 ms | 7.3 to 8.0 ms |
| `--print` of a one-word reply | 24 to 27 ms | 13 to 14 ms |
| `quit` to exit | 10.6 ms | 4.7 ms (about one run in five still takes 10.6 ms) |
| 1,500 turns back to back: Octet CPU | 1.40 to 1.47 s | 0.31 to 0.32 s |
| One 6 MiB ACP tool update (fix's own test) | 3.7 ms | 0.16 ms |
| Key echo, keys 20 ms apart | 9.2 to 11.9 ms | 0.84 to 0.92 ms |
| A key typed while a reply streams | 31 to 32 ms | 22.7 to 23.5 ms (the measuring floor) |
| CPU while a reply streams with a 60 KB draft in the prompt box | 12.6 to 16.5 % | 4.5 to 6.0 % (the same as with no draft) |
| A reply that is one long line: interface CPU | 1.08 to 1.18 s | 0.58 to 0.65 s |
| The `@` popup, 14 keys in a 50,000-file folder (fix's own test) | 0.09 to 0.10 CPU-s | 0.06 CPU-s |

The joined text of every reply equals what the vendor sent, in the `--rpc`
events and in the journal. Memory stays flat at about 5 MB over 1,500 turns,
and idle CPU stays at zero. One measure leaned the wrong way inside its
noise: interface CPU for a 14 s stream of ordinary paragraphs was 0.67 and
0.60 s before, 0.71 and 0.62 s after.

### Hub and relay

| Measure | Before | After |
|---|---|---|
| Journal record to the phone's event, a record after a quiet spell | 43 to 63 ms (up to 100) | 0.5 ms |
| Journal record to the phone's event, in a stream of 100 records a second | 52.7 ms (p90 97) | 12.9 ms (p90 26) |
| The same, in a stream of 10 records a second | 45.6 ms | 0.5 ms |
| Hub CPU while one session streams 100 records a second | 0.61 % of a core | 1.92 %: higher, see below |
| Hub CPU while one session streams 10 records a second | 0.48 % | 0.48 % |
| A session's last records when its link closes | 28 to 51 ms | 0.7 ms |
| Idle hub CPU, 20 sessions | 0.85 to 1.07 % | 0.50 to 0.65 % |
| Idle hub CPU, 1 session | 0.17 to 0.20 % | 0.07 to 0.10 % |
| An approval's push (fix's own test) | 2 to 3 s after the approval | 2 s after it |
| A push to a phone whose link died silently (fix's own test) | 20 to 40 s | 5 to 7 s |
| Relay memory, an idle socket | 137 to 139 KiB | 16.5 to 18.2 KiB |
| Relay memory, a socket that carried a 40 KiB / a 64 KiB message | about 185 / 320 KiB | about 113 / 177 KiB |

A new terminal interface with an old hub, and an old one with a new hub,
both keep working at the old 100 ms polling.

One number is worse than before. While a session streams 100 records a
second, the hub uses 1.92 % of a core against 0.61 %: it now reads that
journal about 40 times a second instead of 10, and each read costs about
0.3 ms of CPU. That buys the phone its events a median 40 ms sooner. With
no spacing between reads the figure was 3.11 %, which is why the reads are
spaced. At 10 records a second, and while idle, the hub uses the same or
less than before. A record that is neither reported by the terminal
interface nor followed by its link closing waits for the once-a-second
timer (median about 0.14 s, up to 1 s), where the limit was 100 ms.

### Phone app

With two to four computers streaming, an approval reaches the app's screens
26, 46 and 50 ms after it arrives (median, p90, worst), against 76, 96 and
100 ms (fix's own test, the app's latency harness). The earlier subscribe
saves one round trip through the relay on every connect; that saving was
not measured in milliseconds.

### Real providers, after the fixes

| Provider | Protocol gate | Session check | `--print`, before against after |
|---|---|---|---|
| Claude | 11 passed, 6 unsupported (unchanged) | 40 turns, every reply right, memory flat at 5.8 to 6.1 MB, journal without gaps | 2.23 s against 2.10 s: level |
| Codex | 12 passed, 5 unsupported (unchanged) | 40 turns and a compact, every reply right, memory flat at 6.3 to 6.5 MB, journal without gaps | 4.28 s against 4.08 s: level |
| Antigravity | not rerun: the account's quota is used up until about 2026-12-26 01:00 IST | | |
| opencode | not rerun: the free models' usage limit is reached; `openai/*` still needs a login | | |

A real provider's turn time is the model's, so these runs show that nothing
broke and nothing slowed, not a gain.

### What was decided along the way

- **Durability on macOS.** A turn's end is now ordered on disk with
  `F_BARRIERFSYNC` instead of a full drive flush. An Octet or system crash
  still cannot lose it; a power cut can lose a session's last records. A
  volume that refuses the barrier gets the full flush, as before.
- **Text is joined, not delayed.** Deltas that are already waiting are
  written and reported together; nothing waits for more input, and a turn's
  end gets a write of its own so the text before it is not held for its
  sync.
- **The hub's reads are spaced.** The terminal interface tells the hub each
  time its journal grew. Reading on every such line cost the hub five times
  the CPU while a session streamed, so a streaming session is read at most
  every 25 ms; an event after a quiet spell is still read at once. The cost
  that remains (three times the CPU of before at 100 records a second) is
  the price of the lower latency; a cheaper read, or a wider spacing, would
  bring it down.
- **A probe moves the regular ping.** The ping that asks a silent phone link
  counts as that connection's regular 20 s ping.

### Left for later

E4, E5, F6, F4 / F7 / F8, M3, M4, T5 and AG-2 stay parked as above. Found by
the reviews of this branch and left: one nudge when a hub connects (idle
sessions stay at 100 ms polling after a hub restart); a batch that would
pass the 64 MiB journal limit is refused whole; tests for the batch split
before a turn's end, for "due when a link is set" and a lower bound on the
spaced reads; the interface's stopping screen still waits for the 33 ms
frame; a relay socket keeps the room it grew for its largest message; a
hub journal read costs about 0.3 ms of CPU (several thread hand-offs), which
is what a streaming session's hub CPU now scales with.
