# ADR 0002 — navi-core: one Navi behind every surface

- **Status:** Proposed
- **Date:** 2026-11-29
- **Ticket:** EPIC-2-T1 (migration tickets NAV-120 to NAV-135)
- **Builds on:** [ADR 0001](0001-platform-electron.md) (Electron stays; it becomes one surface)

## Context

Navi began as one Electron app on one Mac: her brain, her stores and her body (the fairy, the
cursor, the screen) in a single process. The direction has changed. She should be one persistent
agent, like Hermes Agent, that the owner reaches from several places:

- the **desktop fairy** (today's Electron app),
- a **phone chat**, Telegram first,
- later an **Android overlay app**.

Every surface shares one Navi: one mood, one Love Meter, one memory. The owner is preparing an
always-on Intel NUC for her ([`deploy/nuc-setup.md`](../../deploy/nuc-setup.md)): Ubuntu, Node 22,
Tailscale, a `navi` user, and fixed paths. Sections 1 to 7 of that guide are done by hand and this
ADR does not redo them; section 8 (installing navi-core) is filled in by NAV-134.

Three facts about today's code decide the shape of the answer.

1. **The brain is already nearly headless.** `main/conversation.ts` imports nothing from Electron.
   Settings, provider, emotion store, memory store and `emit(ChatEvent)` arrive as dependencies
   (`ConversationDeps`). `src/agent`, `src/shared` and `src/prompt` import no Electron either. The
   seam exists; it is the *stores* and the wiring in `main/index.ts` that are bolted to Electron.
2. **`ChatEvent` is already a protocol.** It is the stream the main process forwards to the chat
   window, and it is already emitted by things other than turns (reminders, confirms, guidance).
   It needs an envelope and a transport, not a redesign.
3. **Some tools are physically about one machine.** `look_at_screen`, `look_near_cursor`,
   `point_to`, `observe_ui`, `act_on_ui` and `guide_through` need a screen, a cursor and a native
   helper. A headless box has none of them. Core must route those calls to a surface that has them,
   and say plainly when none is connected (NAV-97: she never pretends a tool ran).

## Decision

**Split Navi into a headless `navi-core` Node process and thin surfaces.** Core owns everything
that is *her*; a surface owns everything that is *a place she can be seen or heard*. Core is the
only writer of her state. Surfaces talk to it over **WebSocket + JSON**, on Tailscale.

```
  desktop fairy (Electron) ──┐
  Android overlay (later) ───┼── ws/JSON over Tailscale ──►  navi-core  (NUC, systemd)
                             │                               ├─ conversation, agent loop, provider
  Telegram ◄── long-poll ────┘ (adapter runs inside core)    ├─ stores, reminders, calendar sync
                                                             ├─ judgement loop, interruption gate
                                                             └─ safety gate, audit log, event log
```

### 1. What moves into core, and what stays in Electron

Core takes `src/agent`, `src/shared`, `src/prompt`, `main/conversation.ts`, every `*-store.ts`,
reminders, calendar sync, leave-by, the interruption gate and judgement loop, and the safety gate
(`shared/policy.ts`, `main/gate.ts` and its audit log). Electron keeps windows, preloads, the cursor
poll, follow, overlay, marker, click-through, capture (`main/screen.ts`), mic and voice,
permissions and the native helper.

Moved code lands in a new `src/core/` (NAV-121); `src/main/` is Electron only afterwards. Every
file in `src/main` today is assigned below.

| File in `src/main` | Goes to | Notes |
|---|---|---|
| `activity-signal.ts` | **Electron** | Polls the foreground app through the helper. Reports each debounced `ActivityEvent` to core as an `activity` command; the debounce arithmetic stays in `shared/activity.ts`. |
| `bubble-preload.ts`, `bubble-window.ts` | **Electron** | The inactive bubble (NAV-112). Imports `app`, `screen`. |
| `calendar-cache-store.ts` | **Core** | Imports `app` → injected data dir. |
| `calendar-connection.ts` | **Core** | Already Electron-free. Its `RedirectListener` dep is served by the desktop (capability `browser`, below). |
| `calendar-store.ts` | **Core** | Imports `app` and `safeStorage` → data dir and file-backed secret. |
| `calendar-sync.ts` | **Core** | Already Electron-free. |
| `chat-preload.ts`, `chat-window.ts` | **Electron** | The chat panel. |
| `click-through.ts` | **Electron** | |
| `conversation.ts` | **Core** | Already Electron-free. `ChatEvent` moves to `shared/protocol.ts`. |
| `cursor.ts` | **Electron** | The single cursor poll. |
| `emotion-store.ts` | **Core** | Imports `app` → data dir. |
| `exec.ts` | **Electron** | Voice binary paths; imports `app.getAppPath()`. Only voice uses it. |
| `follow.ts` | **Electron** | |
| `gate.ts` | **Core** | Already Electron-free. `confirm` becomes the confirm table (§ Presence). Audit log becomes durable. |
| `guidance.ts` | **Core** | The step sequencer. Its flight and pause deps become `pointing` tool calls plus the `guide`/`guideEnd` events the desktop already reacts to (the follow pause stays in Electron, driven by those events). |
| `helper.ts` | **Electron** | The native helper process. |
| `index.ts` | **Electron**, split | The wiring is decomposed: assembly of stores, conversation, reminders, calendar, judgement and gate moves to `src/core/main.ts`; window, hotkey, capture and voice wiring stays. |
| `leave-by-store.ts` | **Core** | Imports `app` → data dir. |
| `marker.ts` | **Electron** | The cursor ring (NAV-99's visible half). |
| `memory-store.ts` | **Core** | Imports `app` → data dir. |
| `notes-store.ts` | **Core** | Imports `app` → data dir. `notes.json` also holds reminders. |
| `notice-store.ts` | **Core** | Imports `app` → data dir. |
| `onboarding-preload.ts`, `onboarding-window.ts` | **Electron** | First-run panel. Its provider step now writes core settings over the protocol. |
| `outcome-log-store.ts` | **Core** | Imports `app` → data dir. |
| `overlay.ts` | **Electron** | |
| `permissions.ts` | **Electron** | macOS permission panes. Core does its own provider reachability check. |
| `preload.ts` | **Electron** | |
| `reminders.ts` | **Core** | Already Electron-free; one timer, restart-safe. |
| `screen.ts` | **Electron** | Capture. The only code that sees pixels. |
| `settings-preload.ts`, `settings-window.ts` | **Electron** | The panel edits core settings over the protocol. |
| `settings-store.ts` | **Core** | Imports `app` → data dir. Desktop-only settings (hotkey, idle fps, voice) split into a small desktop-local file that stays in `userData`. |
| `voice.ts` | **Electron** | Piper and whisper. The mic transcribes locally and sends text; the speaker reads `delta`/`done` events. |

### 2. Replacing every Electron import in a core-bound module

`grep "from 'electron'" src/main` finds exactly these in core-bound modules. Each has a named
replacement; nothing else in core-bound code touches Electron.

| Module | Electron use | Replacement |
|---|---|---|
| `settings-store.ts`, `emotion-store.ts`, `memory-store.ts`, `notes-store.ts`, `notice-store.ts`, `leave-by-store.ts`, `outcome-log-store.ts`, `calendar-cache-store.ts` | `app.getPath('userData')` | An injected **data dir**: `dataDir()` from `src/core/paths.ts`, which returns `NAVI_DATA_DIR`. On the NUC that is `/var/lib/navi`, set by the systemd unit. Elsewhere it is whatever `NAVI_DATA_DIR` says, or, when unset, a per-user default (`~/Library/Application Support/navi-core` on macOS, `$XDG_DATA_HOME/navi-core` on Linux). Each store takes the directory as an argument so tests use a temp dir. |
| `calendar-store.ts` | `safeStorage` (OS keychain encryption) | A **file-backed secret** at `<dataDir>/secrets/calendar-token.json`, written with mode `0600` inside a `0700` directory, via write-temp-then-rename. `safeStorage` does not exist headless and its ciphertext is not portable between machines. On the NUC the data dir is already `navi`-only (`install -d -o navi -g navi -m 700`). |
| `calendar-store.ts` (the 'no encryption available' refusal) | `safeStorage.isEncryptionAvailable()` | Removed. The guard it implemented ("a token must not land somewhere it shouldn't") is now the file mode, checked at write and read: a token file more permissive than `0600` is refused with a plain error. |
| `settings-store.ts` (API keys, Telegram token, calendar client secret) | secrets inside `settings.json` | Secrets come from **`/etc/navi/core.env`** through the environment and win over `settings.json`; they are never written back to it. Anywhere else, the same variables come from the shell or a `0600` env file. `redact()` (NAV-81) still wraps every log line. |
| `exec.ts` | `app.getAppPath()` | Stays in Electron (voice only), so it needs no replacement. Listed so the grep result is accounted for. |

`main/conversation.ts`, `reminders.ts`, `gate.ts`, `calendar-connection.ts`, `calendar-sync.ts`,
`guidance.ts` and all of `src/agent`, `src/shared` and `src/prompt` already import no Electron.
NAV-121 adds a test that fails if any file under `src/core`, `src/agent`, `src/shared` or
`src/prompt` imports `electron`, so the boundary cannot erode.

The design builds on `ConversationDeps` as it stands: `settings()`, `createProvider()`, `registry`,
`emotion`, `memory` and `emit(ChatEvent)` are exactly what core supplies. The one dep that changes
is `onSend()`. It exists to freeze the cursor sample the screen tools crop around (NAV-99), which is
a surface's fact, not core's. It is replaced by turn **context** carried on the `send` command (§
Tool routing).

### 3. Wire protocol

**Transport.** WebSocket, one connection per surface, JSON text frames, UTF-8. Plain `ws://`: the
traffic runs inside Tailscale's WireGuard tunnel, so TLS would add certificate upkeep and nothing
else. Core listens on one port (default `7420`, `NAVI_CORE_PORT`).

**Version and handshake.** Every connection opens with the surface's first frame:

```jsonc
// surface → core, must be the first frame, within 5 s
{ "t": "hello", "v": 1, "token": "…", "surface": { "id": "desktop-mac", "kind": "desktop" },
  "capabilities": ["screen", "pointing", "ui", "browser"], "lastSeq": 4182, "epoch": "e9f1…" }

// core → surface
{ "t": "hello_ok", "v": 1, "core": "0.3.0", "epoch": "e9f1…", "head": 4190,
  "resume": "replay" | "snapshot" }
```

- `v` is an integer protocol version. Core supports the current version and the one before it. A
  surface with an unsupported `v` is closed with code `4002` and a reason naming the supported
  range, so a stale desktop says "I need updating" instead of failing mysteriously.
- `kind` is `desktop`, `telegram` or `android`. `id` is stable per install and is what presence and
  resume key on.
- `capabilities` is the set of tool capabilities the surface can serve **right now**. A surface
  that loses a permission re-advertises with a `caps` frame; that does not reconnect.
- Anything before `hello`, malformed JSON or an unknown frame type closes the socket (`4000`).

**Core → surface frames.**

```jsonc
{ "t": "event", "seq": 4191, "at": 1764400000000, "turn": 212, "event": { /* ChatEvent */ } }
{ "t": "call",  "callId": "c-77", "tool": "look_near_cursor", "args": {}, "needs": "screen",
  "context": { "cursor": { "x": 812, "y": 440, "display": 1 } }, "deadlineMs": 15000 }
{ "t": "ping" }
```

The `event` frame wraps the **existing `ChatEvent` union unchanged** (`provider`, `start`, `delta`,
`tool`, `done`, `error`, `emotion`, `reminder`, `confirm`, `guide`, `guideEnd`) with a per-event
`seq`: one strictly increasing integer across all events, assigned by core before delivery. The union
gains two members and loses one:

- **`user { text, from }`**: the message that began a turn, so every surface can show what you said
  from another one.
- **`confirmClosed { id, by }`**: a confirm was answered or expired; withdraw its card or buttons.
- **`listening` leaves the union.** It is the desktop's local mic state, never core's. (`ChatEvent`
  itself moves to `shared/protocol.ts`, because both sides import it.)

`call` frames are **not** events. They are addressed to one surface, are not sequenced, and are not
replayed (see Tool routing).

**Surface → core commands.** A small set; every one is a frame `{ "t": …, … }`.

| Frame | Fields | Meaning |
|---|---|---|
| `send` | `text`, `context?` | A message from the user. `context` is the surface's view of the world frozen *when they sent it* (the NAV-99 cursor sample). |
| `cancel` | `turn?`, `halt?` | Stop the running turn. `halt: true` is the kill switch (`gate.halt()`). |
| `answer` | `id`, `yes` | The answer to a `confirm`, by id. |
| `feedback` | `turn`, `up` | The explicit 👍/👎 on a reply (NAV-101). |
| `result` | `callId`, `ok`, `data?` or `reason?` | The outcome of a `call`. |
| `ack` | `seq` | The highest `seq` this surface has shown. Drives reminder delivery and trimming. |
| `presence` | `foreground` | Foreground heartbeat, every 15 s while foregrounded (§ Presence). |
| `activity` | `ActivityEvent` | The desktop's debounced foreground-app change, input to the judgement loop. |
| `caps` | `capabilities` | Capabilities changed. |
| `clear_logs` | | Clears the judgement and audit logs from the "what Navi sees" panel (NAV-118). |

The first five are the conversation. `ack`, `presence`, `activity`, `caps` and `clear_logs` are plumbing a
surface needs to be a good citizen, and each exists because a design requirement below needs it.
Every command is validated on arrival with the same coercion style as `applyUpdate`: a value off
the wire is a value someone typed, however it is declared.

**One conversation.** There is one history, one memory, one turn at a time. A `send` that arrives
mid-turn is queued FIFO (at most 3; beyond that, an `error` event with a plain "I'm still busy").
Each turn is tagged with the surface that began it; its events go to every surface, which is how
the desktop shows a conversation that started on the phone.

### 4. Auth

- **A shared token** lives in `/etc/navi/core.env` as `NAVI_CORE_TOKEN` (which `nuc-setup.md`
  already reserves for "the token surfaces use to connect"). It is sent in `hello` and nowhere else,
  never in a URL (URLs get logged).
- Core compares it in **constant time**: both sides hashed with SHA-256, then
  `crypto.timingSafeEqual` over the two digests, so a length difference leaks nothing.
- Failures close with `4001` after a fixed 500 ms delay and count against a per-address limit of 5
  per minute, after which the address is refused outright for a minute.
- The token is **never logged**: no frame is logged raw, and any structure that could reach a log
  goes through `shared/redact.ts` (names matching `token`/`key`/`secret` are masked whatever their
  value). The desktop stores its copy with `safeStorage`, which is fine on a Mac and is surface-side.
- **Bind address.** Core binds only to the Tailscale interface, never `0.0.0.0`: `NAVI_CORE_HOST`
  if set, otherwise the first IPv4 of `tailscale0`. nuc-setup.md's `ufw allow in on tailscale0`
  already lets exactly that traffic in, and section 4 denies everything else, so no firewall change
  is needed. If the interface is not up yet, core retries every 5 s (the unit also orders itself
  after `tailscaled.service`) rather than falling back to a wider bind. On a Mac without Tailscale
  the default is `127.0.0.1`.
- **Telegram** uses long-polling (`getUpdates`), so it opens no inbound port. Only the owner's chat
  id (`TELEGRAM_CHAT_ID`) is served; any other chat is ignored silently. Its bot token is
  `TELEGRAM_BOT_TOKEN` in `core.env`.

### 5. Catch-up: an offline surface comes back

- **A bounded, durable event log** at `/var/lib/navi/events/`: append-only JSONL segments, rotated
  at 1 MB, capped at the newest 2,000 sequenced events or 7 days, whichever is smaller. Non-delta
  events are flushed before they are sent. Streaming `delta`s are compacted into their turn's
  `done` when the turn ends, so the log holds replies, not keystrokes of text.
- **Resume.** `hello.lastSeq` is the last event the surface showed. If it is still in the log,
  core answers `resume: "replay"` and sends every later event in order, then goes live. A surface
  never has to ask twice, and replay is idempotent because events carry their `seq`.
- **Snapshot fallback.** If `lastSeq` is older than the log's tail, or the `epoch` differs (the
  data dir was replaced or restored), core answers `resume: "snapshot"` and sends one `snapshot`
  event instead of the missed history: current mood (`emotion` event contents), open confirms,
  undelivered reminders, and the last few exchanges for context. Then it goes live. A fresh
  install is the same path with `lastSeq: 0`.
- **Reminders are never lost.** A reminder is *undelivered* until a surface `ack`s past it (or
  Telegram accepts the message). While nothing is connected, `reminders.ts` keeps firing into the
  log, and they land in the snapshot or the replay.
- **Telegram's own catch-up** is Telegram's: updates wait server-side for 24 hours and core
  persists its update offset in the data dir, so messages sent while core was down are answered
  when it returns.

### 6. Tool routing

Each tool declares the capability it needs; the registry entry gains `needs?:`.

| Capability | Tools | Served by |
|---|---|---|
| `screen` | `look_at_screen`, `look_near_cursor` | a surface that can capture (desktop; Android later) |
| `pointing` | `point_to`, `guide_through` (its pointing steps) | desktop (fairy flight), Android overlay |
| `ui` | `observe_ui`, `act_on_ui` | a surface with the accessibility helper |
| `browser` | calendar consent redirect | a surface that can open a browser and run the loopback listener |
| *(none)* | `save_note`, `set_reminder`, `list_notes`, `remember`, `note_preference` | core itself |

The tool definitions stay in core, so the model sees one native schema per tool and nothing routes
on the user's text (NAV-83). The `run` of a capability tool becomes a call to the **ToolHost**:

1. Pick the surface. A connected surface that advertised the capability, preferring the one that
   began the turn, then the one with the highest presence score.
2. Send a `call` frame with a deadline (15 s for `screen`, 30 s for `ui`, the existing 20 s advance
   timeout for guidance). Await the matching `result`.
3. **None connected, a timeout, or the surface drops mid-call:** the tool fails with a plain
   reason (`"no connected surface can see the screen right now"`), the `tool` event reports
   `fail`, and the model receives that reason as the tool result. It is the model's job to say
   "I can't see your screen right now" in her own voice; core never invents a result (NAV-97).
   A late `result` for a call that already failed is dropped by `callId`.
4. `call` frames are never replayed after a reconnect. A screenshot of a moment that has passed is
   worse than an honest failure.

**A turn from any surface may use desktop tools when the desktop is connected.** Ask from Telegram
"what's on my screen?" and core sends the call to the desktop. The **NAV-99 frozen cursor sample
travels with the turn**: the `send` command's `context` holds it, sampled by the surface at the
moment the user sent, and core copies it into every `call` of that turn. A turn that began on
Telegram has no cursor sample, so the desktop freezes its own at the moment the `call` arrives and
shows the marker ring as it always does, so the owner can see where she looked.

### 7. Presence and delivery

**Presence** is the surface with the most recent *user input or foreground heartbeat*. A `send`,
an `answer` or a `feedback` stamps input; a `presence { foreground: true }` heartbeat stamps every
15 s while the app is foregrounded and expires after 45 s. Telegram messages count as input.

**Delivery of anything unprompted** (proactive remarks from the judgement loop, reminders, leave-by
nudges, approval requests):

1. Send to the present surface.
2. If that surface does not `ack` within 10 s, or there is none, send to **Telegram**.
3. If Telegram is unreachable too, **hold**: the event is in the log and arrives by catch-up. A
   reminder is not marked delivered until step 1 or 2 succeeded.

A remark still goes through the interruption gate first, in core, exactly as today; presence only
decides *where*, never *whether*. Delivery to the desktop uses the inactive bubble (NAV-112) and
never raises or focuses a window.

**Approvals are answered once.** `gate.confirm` becomes a confirm table in core: `{ id, status:
open | answered | expired, answeredBy }`, with ids unique for the life of the data dir. The card goes
to the present surface first, falling back to Telegram as above; a `confirm` is also broadcast in
the log so an open surface can show it. The **first** `answer` for an id wins atomically; core then
emits `confirmClosed { id, by }` and every other surface withdraws its card (Telegram edits the
message and removes the buttons). A second `answer` gets `confirmClosed`, never a second action.
A confirm nobody answers in 5 minutes expires as **no**, as does one open when core restarts, which
matches the gate's rule that an unanswered confirmation is a refusal. Every decision, whichever
surface answered, is appended to a durable audit log (`/var/lib/navi/audit.jsonl`, bounded), where
today's is in memory.

### 8. How she feels on each surface

- **Desktop.** The chat header keeps her tint, emotion and relationship, driven live by the
  `emotion` events from core rather than a local store. Arriving events never steal focus (NAV-112,
  its decision 13): unprompted ones go to the inactive bubble, and `snapshot`/`replay` redraws
  update the panel quietly. Voice stays here: the mic transcribes locally and sends text, and the
  speaker reads core's `delta`/`done` text.
- **Telegram.** Each reply opens with a one-line header carrying the same mood and relationship
  (for example `✦ playful · close friends`), then the reply, sent when the turn is `done` (a typing
  indicator shows during it; edit-streaming would trip rate limits). Approvals are an inline
  **Yes / No** keyboard whose callback is the `answer` command; reminders arrive as ordinary
  messages.
- **Losing core.** A surface that loses the socket never shows a blank error. The desktop dims the
  fairy and slows her to an asleep state, replaces the chat header with a quiet "can't reach home;
  I'll keep trying", disables the input but keeps any draft, and reconnects with backoff (1 s
  doubling to 30 s, with jitter). When she wakes, resume or snapshot repaints her mood. There is
  **no automatic failover to a local Navi**: two Navis would fork her mood and her memory, which is
  the one thing this design exists to prevent.

### 9. Deployment and data

Paths are exactly as `deploy/nuc-setup.md` fixes them:

| What | Where |
|---|---|
| Service user | `navi` (no login shell) |
| Data: stores, event log, audit log, secrets | `/var/lib/navi` |
| Secrets and settings for the service | `/etc/navi/core.env` (root and `navi` only) |
| The app | `/opt/navi` |
| Backups | `/var/backups/navi` (already covers `/var/lib/navi`, so the event log and secrets are backed up with no change) |

`core.env` carries: `NAVI_CORE_TOKEN`, `NAVI_CORE_HOST`/`NAVI_CORE_PORT` (optional), the model API
key(s), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and the calendar client credentials. The unit
file, shipped as `deploy/navi-core.service`:

```ini
[Unit]
Description=navi-core, Navi's brain
After=network-online.target tailscaled.service
Wants=network-online.target tailscaled.service

[Service]
User=navi
Group=navi
WorkingDirectory=/opt/navi
EnvironmentFile=/etc/navi/core.env
Environment=NAVI_DATA_DIR=/var/lib/navi
ExecStart=/usr/bin/node /opt/navi/dist/core/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/navi
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

**Core runs unchanged on macOS or Linux.** It uses only Node's own APIs (`node:fs`, `node:crypto`,
`node:http`, `ws`) and a data dir and bind host that come from the environment. The same
`dist/core/main.js` runs under the systemd unit on the NUC and from a terminal on a Mac with
`NAVI_DATA_DIR` pointed anywhere (defaults above). Nothing under `src/core` may import Electron, use
a macOS-only API or shell out to a platform binary; the capture and helper work that is
macOS-specific lives only in the desktop surface.

**One-time import of today's data.** `node dist/core/main.js import-userdata <dir>` copies the
existing Electron `userData` files into the data dir so the Love Meter survives: `settings.json`,
`emotion.json`, `memory.json`, `notes.json` (which holds the reminders), `outcome-log.json`, plus
`leave-by.json`, `calendar.json` and `notice.json`. Each is parsed with its store's own `coerce`
before it is written, files are written `0600`, it refuses to overwrite an existing `emotion.json`
without `--force`, and it is idempotent. `calendar-token.bin` is **not** imported: it is
`safeStorage` ciphertext and cannot be read off the Mac, so the owner reconnects the calendar once
(NAV-108's flow, which already exists). The files travel over Tailscale (`scp`), which needs no new
setup.

## Consequences

### What this buys

- One mood, one Love Meter, one memory, because there is one writer. Surfaces are caches of her.
- The desktop app gets simpler: it loses six stores, the reminder timer, the agent loop and the
  judgement loop, and keeps what only a Mac can do.
- Reminders and proactive remarks work while the Mac is shut, which a companion on a laptop never
  could.
- Telegram and Android cost one adapter each; neither re-implements her.

### Accepted costs

- **The desktop depends on the network for everything she says.** When the NUC or Tailscale is
  down, she sleeps (§ 8). ADR 0001's "core path must work offline" now means *core-offline*:
  Ollama running on or beside the NUC with no cloud account. It no longer means the Mac works alone.
- **Latency per token gains a hop.** Over Tailscale on a home network this is milliseconds, small
  against model latency. Tool calls to the desktop add a round trip, bounded by the deadlines above.
- **Settings move.** The settings window and first run edit core's settings over the protocol, and
  the calendar must be reconnected once after import.
- **A shared token is a single point of trust.** Anyone with it and a Tailscale address can talk
  as the owner. It is acceptable on a personal tailnet; per-surface tokens are a later change that
  needs no protocol change (the `hello` already names the surface).
- **The test suite grows a layer**: protocol and routing tests run over a real loopback socket with
  fake surfaces, still offline, still under a few seconds.

### Discovered constraints

- `ChatEvent` is imported by the renderer from `main/conversation.ts` today; moving it to
  `shared/protocol.ts` touches `renderer/chat.ts`, the one place this migration reaches into the
  renderer.
- `safeStorage` ciphertext is machine-bound, which is why the calendar token cannot migrate.
- `gate.ts`'s audit log and `index.ts`'s interruption and judgement state are in memory today. They
  become durable and bounded in core; clearing them from the "what Navi sees" panel must still work
  (NAV-118), so NAV-128 gives core a `clear_logs` command for the panel to call.

### Migration tickets (backlog.md, section 6)

Each is sized for one 60-minute agent run and is testable offline.

| Ticket | Subject |
|---|---|
| NAV-120 | Data dir and file-backed secrets for the stores |
| NAV-121 | Move core modules to `src/core`; electron-import boundary test |
| NAV-122 | Protocol types, version and frame codec |
| NAV-123 | Durable bounded event log, resume and snapshot |
| NAV-124 | Core WebSocket server: handshake, constant-time token, bind host |
| NAV-125 | Headless core runtime: assembly, turn queue, commands |
| NAV-126 | Surface registry, presence and capability tool routing |
| NAV-127 | Confirm table, once-only answers, durable audit log |
| NAV-128 | Judgement loop, interruption gate and unprompted delivery in core |
| NAV-129 | Desktop core-link: reconnect, resume, events to the chat window |
| NAV-130 | Desktop serves tool calls, presence, activity and cursor context |
| NAV-131 | Telegram adapter: long-poll, owner allowlist, mood header |
| NAV-132 | Telegram approvals and reminders |
| NAV-133 | `import-userdata` |
| NAV-134 | systemd unit and nuc-setup section 8 |
| NAV-135 | Cutover: the desktop drops its local stores |

## Alternatives considered

**Keep the brain in Electron and expose it.** Run the app on the NUC headless or point Telegram at
the Mac. Rejected: the Mac sleeps and travels, and Electron has no business on a server (no display,
a 356 MB baseline from ADR 0001).

**A request/response HTTP API plus push.** Rejected: the stream is the product (deltas, a fairy
reacting to mood, confirms that outlive a turn), and polling or SSE plus a second channel for
commands is two transports where one socket does it. WebSocket also lets core *call* a surface,
which tool routing needs.

**A message broker (MQTT, NATS, Redis streams).** Rejected as machinery: one writer, a handful of
clients and a 2,000-event log do not need a broker, and a durable JSONL log with sequence numbers
gives resume for free.

**Per-surface copies of her state, synchronised (CRDTs).** Rejected: every state she has (mood, the
Love Meter, memory decay) is a function of ordered turns, and concurrent edits to it are not
mergeable in any way the owner would call "the same Navi".

**Run Telegram as a separate process that connects like any other surface.** Reasonable, and
nothing in the protocol prevents it. Rejected for now: it adds a second unit and a second set of
secrets for an adapter that is a few hundred lines. It speaks the same `SurfacePort` in-process, so
splitting it out later is a move, not a redesign.

**Fail over to a local Navi when core is unreachable.** Rejected, see § 8: it forks her state.

**TLS and per-device certificates.** Rejected for now: Tailscale already authenticates and encrypts
every packet between the owner's devices, and the shared token covers the application layer.
