# Navi

A desktop AI companion. She floats on your desktop in a transparent always-on-top window,
follows your cursor, answers questions about what is on your screen, and has a persistent
emotional state and a relationship with you that accumulates over time.

The owner's own description of what she is for, which should override any inference you draw
from the code:

> Someone close at hand that I can talk to, make friends with, make notes and get reminders, ask
> her to point something out on the screen. Instead of screenshotting something weird and sending
> it to Claude, I should be able to say "hey Navi, what's this near my cursor?" Maybe she'll say
> "I don't know and you suck" because I've been treating her badly. She should be somewhat
> capricious, so I need to look after her, like a virtual pet.

**She is a companion first and an agent second, and her moods really do affect her competence.**
That is intended rather than tolerated, and it means she is explicitly not for work that has to
be right the first time every time. The one line a mood may never cross is honesty: it may make
her terse, reluctant or unwilling, and it may never make her invent a fact or misreport your
screen. See [`mission_statement.md`](mission_statement.md) § "The position" (NAV-97).

## Installing her on a Mac

Download [Navi-arm64.dmg](https://github.com/Ghigog/navi-agent/releases/latest/download/Navi-arm64.dmg),
open it, and drag Navi into Applications. The first time, macOS blocks her because she is not
notarised: open System Settings › Privacy & Security and click Open Anyway. After that she opens
like any other app.

Uninstalling her (dragging Navi to the Bin) makes her forget everything. macOS leaves her data in
`~/Library/Application Support/Navi`, so each copy of the app is recorded there by its inode in
`install.json`, and a new copy (from the .dmg again, after an uninstall or over the old one) empties
that directory before anything loads: settings, key, memories, notes, and first run starts over.
Reopening the same copy keeps everything (`src/main/fresh-install.ts`).

Every push to main rebuilds the .dmg (`.github/workflows/mac-app.yml`), bundling `bin/`'s
helper and voice binaries into the app. `npm run package:mac` builds the same thing locally into
`release/`. Apple Silicon only, because the committed binaries are.

## Running her from source

```
npm install
npm test          # offline: no display, no network, no model
npm run typecheck
npm run build
npm start         # needs a display; macOS for the overlay behaviour
```

A redeploy resets her; closing and reopening the same build keeps everything
([emotions.md](emotions.md) § 10). `npm run build` writes a new build stamp into the bundle each
time it runs, and that is the build the .dmg and the NUC update ship. When core starts on a stamp
other than the one in `build-stamp.json` in its data directory (or finds no such file), it resets
her emotions to a new Navi and empties `memory.json` and `sessions/`, then records the stamp.
Settings, `mcp.json`, notes, reminders and goals are kept. `npm start` runs `npm run build`
first, so while she is being tested every `npm start` is a new Navi. `npm run core` and
`npm run dev` build with the stamp `dev`, which never resets her and never touches the file
(`src/core/redeploy.ts`).

`npm start` runs her from source. She is an Electron + TypeScript app
([ADR 0001](docs/adr/0001-platform-electron.md)); the Godot 4 original was deleted by NAV-105
once the port reached parity, and lives on only in git history.

`npm run core` runs her headless instead, with no Electron and no display: `navi-core`, which
owns the conversation, mood, memory, notes, reminders and settings and serves the protocol of
[ADR 0002](docs/adr/0002-core-and-surfaces.md) over a WebSocket. It builds first, then starts.
It is configured by environment variables:

| Variable | |
|---|---|
| `NAVI_CORE_TOKEN` | Required. Surfaces present it in `hello`; core refuses to start without it. |
| `NAVI_CORE_HOST` | Optional. An IP address, or `tailscale` for the address of `tailscale0`. Default `127.0.0.1`; never a wildcard. |
| `NAVI_CORE_PORT` | Optional. Default `7420`. |
| `TELEGRAM_BOT_TOKEN` | Optional. With `TELEGRAM_ALLOWED_USER_ID`, turns the Telegram surface on (long polling, no open ports). |
| `TELEGRAM_ALLOWED_USER_ID` | Optional. The one Telegram user id she answers; everyone else is ignored and logged. |
| `TELEGRAM_API_URL` | Optional. Bot API base URL override. Default `https://api.telegram.org`. |
| `NAVI_DATA_DIR` | Optional. Where `emotion.json`, `memory.json`, `notes.json`, `settings.json` and `mcp.json` (the MCP servers, with their env and header secrets) live. Default `~/.local/share/navi-core` (macOS: `~/Library/Application Support/navi-core`). |
| `NAVI_LOG_DIR` | Optional. Where the logs go: `navi.log` (every message, her replies, each tool call with its arguments and result, core's errors) and `desktop.log` (what the desktop app prints). Each rotates at 5 MB, three old files kept. Default `~/Library/Logs/Navi` on a Mac (the desktop passes it to the core it starts); elsewhere, or beside an explicit `NAVI_DATA_DIR`, `<data dir>/logs`. Settings › Diagnostics › Open log opens `navi.log`. |
| `OPENAI_API_KEY` | Optional. Overrides the key in `settings.json` and is never written to disk. Every provider with an `envKey` in `src/shared/providers.ts` works the same way. |
| `ANTHROPIC_API_KEY` | Optional. Same as `OPENAI_API_KEY`, for the Anthropic provider. |

On the NUC it runs as a service: see [deploy/nuc-setup.md](deploy/nuc-setup.md), section 8.

First launch opens on an envelope with her light inside, lying on the desktop with no window around it. Opening it lets her out onto the desktop,
where she starts following you, and leaves behind a letter about what she is and how her moods
work (`src/shared/letter.ts`, the owner's own words). The envelope rustles; the sounds are made
live from filtered noise (`src/renderer/rustle.ts`), so there are no audio files. Clicking away from the letter, or pressing the summon key once she is out, puts it away.

The summon key opens the chat pill, which wears a small triforce (`src/shared/triforce.ts`):
power (red, top) opens Actions, wisdom (blue, left) Interact, courage (green, right) Navi, and the empty triangle between them Diagnostics, each
as a panel of the pill's own glass beside it (`src/main/settings-panel.ts`, the Settings page
loaded with `?panel=1`). Each piece, a flat triangular chip at the left of the pill, is as bright as that feeling is
high, its panel is tinted in its colour and grows out of it, and a piece glows when its page needs something: courage until
her mind is connected (`mindReady` in `src/shared/onboarding.ts`) or while voice is on without
her voice, wisdom when voice is on without the microphone or the screen was refused, power when
she has been stopped or the calendar lost access. Choosing to run her on this computer
offers to fetch what is missing, Ollama and her model, on one press (`src/main/mind-setup.ts`;
macOS installs the app into Applications, elsewhere the Ollama site opens). Once connected, the
key opens the chat. She asks for the macOS permissions herself, in conversation, when it fits:
her abilities section tells her what she lacks, and `ask_permission` (a desktop tool,
`src/agent/permission.ts`) shows macOS's prompt once you agree. She opens and quits apps when you ask (`open_app`, `close_app`, `src/agent/apps.ts`): no card, since a
quit is the app's own ⌘Q and asks about unsaved work itself, but the stop key cancels either while it is in flight (nothing stays stopped afterwards). When she asks you to set something up
in Settings, `show_settings` (`src/agent/settings-hint.ts`) lights that page's piece until you open
it: asking you to add a connection lights power, the red one.

Settings has four pages. **Navi**: the model and the Ollama server, then where her mind lives,
then her voice. Her voice and hearing models are ours, not a setting: they are pulled on their
own press into `userData/voice`, and found there before `bin/`. **Interact**: the keys, one
Voice switch (speaking and hearing together; turning it on asks for the microphone) and "See
the screen" (`seeScreen`; off withholds her screen tools, on asks for Screen Recording).
**Actions**: her connections in one list, like Claude desktop's, with one "Add a connection"
menu for the calendar, apps on this computer and custom MCP connectors. **Diagnostics** (in the
Settings window, ⌘, from the chat): what went wrong, her memory, the chat log (every kept conversation, whole, from the `sessions:get`
query) and the last prompt.

The local default is `gemma4:e2b` (NAV-153), which sees, calls tools and is the fastest model
that passed the harness; onboarding checks the Ollama version it was measured on (0.40.2) and
says so when yours is older. Pull it with `ollama pull gemma4:e2b`. A stored `llama3.2:3b` is
left alone and Settings suggests the new default beside it. A **speed check**,
`npm run core -- --check`, times the brain's home and says in plain words when it is too slow to
think locally (below 10 tokens a second). When the brain is somewhere else, Settings shows its
model read-only; the model is changed where she lives.

Settings that matter for speed: `ollamaContext` (8192) and `ollamaKeepAlive` (`30m`), forwarded
to core. She is warmed on launch and on wake, so the first message of the day is not the slow
one.

The app icons — `build/icon.{png,icns,ico}` for the desktop and the Android launcher icons —
are generated from `navilogofinal.png` by `python3 scripts/make_icons.py` (needs Pillow) and
committed; re-run it after changing the logo.

For voice, `./setup_models.sh` fetches the whisper and piper models into `bin/`, and
`./install_piper.sh` installs piper itself. Both halves of voice are off until you turn them on.

For computer use (NAV-90), `./build_helper.sh` compiles the native accessibility helper and
drops it at `bin/navi-helper`. It also needs Accessibility granted to it in System Settings ›
Privacy & Security › Accessibility, as its own row separate from Navi's own grant — there is no
API to grant it from code. The checklist's "Add navi-helper" button makes the helper ask macOS
for trust, which adds it to the list switched off, then opens a Finder window with the binary
selected and the Accessibility pane; if it is still not listed, click + and choose it. Turn it
on and the checklist picks it up without a relaunch.

CI runs the four commands above on every push and pull request
([`.github/workflows/ci.yml`](.github/workflows/ci.yml), NAV-82). It skips the Electron binary
download, because nothing but `npm start` needs it — keep it that way: a suite that needs a
display, a network or a running Ollama is a suite that goes red for reasons that are not about
the code. The Android app's tests and debug APK are their own workflow
([`.github/workflows/android.yml`](.github/workflows/android.yml)), run only when the phone app or
the renderer and shared code it bundles change.

## Running her on Android

A sideloaded Kotlin app in `android/` puts the same fairy over your other apps as a client of
`navi-core` (reached over Tailscale); nothing about who she is lives on the phone. The fairy is
`src/renderer/android-fairy.ts` inside a transparent WebView, so build the bundle first:

```
npm run build                                    # copies the fairy into android/app/src/main/assets
cd android && ./gradlew testDebugUnitTest assembleDebug   # needs JDK 17 and the Android SDK
```

Install `android/app/build/outputs/apk/debug/app-debug.apk`, open Navi, enter core's
`host:7420` and its token (for her own core on the Mac: Settings › Navi › More devices, which also
makes that core listen on the Mac's Tailscale address after a restart), and allow "display over other apps" and notifications. Later tools
register on `NaviApp.tools` (`ToolHost`) without touching the core connection.

Navi's settings in the app are the Mac's own Settings page (`src/renderer/android-settings.ts`):
each read or change goes to core as a `settings:relay` query, and core asks the connected Mac,
which answers with its Settings window's own handler (`src/shared/settings-relay.ts`).

## Documentation

- [`mission_statement.md`](mission_statement.md) — who she is, and the bound on her moods.
- [`deploy/nuc-setup.md`](deploy/nuc-setup.md) — preparing the always-on home Linux box that will
  run navi-core.
- [`memory.md`](memory.md) — how what she is told fades, strengthens with use and becomes core.
- [`emotions.md`](emotions.md) — the Triforce emotion system: the three dimensions, the composite
  emotions, the Love Meter, and how each reaches the prompt.
- [`docs/adr/0001-platform-electron.md`](docs/adr/0001-platform-electron.md) — why Electron, with
  the spike's measurements.
- [`docs/adr/0004-one-brain.md`](docs/adr/0004-one-brain.md) — one model kept warm, no router or
  thinker tier: the decision, the measurements, what it does not do, and what would reopen it.
  Its design and risk assessment are in
  [`docs/proposal-one-brain.md`](docs/proposal-one-brain.md).
- [`eval/README.md`](eval/README.md) — the eval harness: `npm run eval -- --model <name>` scores
  a model as Navi, needs a running Ollama, and is never part of `npm test` or CI. Results are
  committed under `eval/results/`.
- [`backlog.md`](backlog.md) — the plan. Opens with Implementation Order, which is the sequence;
  ticket IDs are identity and never sequence.
- [`done.md`](done.md) — historical index of completed tickets, and an accuracy audit of them.

## Layout

```
src/prompt/     the system prompt. All prompt text lives here and nowhere else (NAV-85). Two
                renderers: `assembleStatic` (the prefix, identical every turn) and `turnContext`
                (the one-line block on the newest message). See ADR 0004.
src/agent/      provider seam (Ollama over its native API, the rest over chat completions), the
                model-facing tool list (`merged-tools.ts`), the screen tools, the UI tools
                (NAV-90), the guidance, goal, memory and note tools, the agent loop, turn assembly,
                warm-up, the brain speed check, and the cheap side-calls (the mood read, summary).
src/core/       navi-core, her brain (ADR 0002): the runtime, the stores, the protocol server and
                the abilities she knows she lacks. `npm run core` runs it headless.
src/telegram/   the Telegram surface.
eval/           the harness's cases, stub tools and results (`npm run eval`, see eval/README.md).
src/main/       Electron main process: the five windows, the cursor poll that drives
                click-through and following, capture, voice, the native helper client (NAV-90),
                the three stores, the reminder timer, the guidance controller, the safety gate,
                settings, hotkeys, and conversation.ts — the thing that finally calls takeTurn.
src/renderer/   the fairy canvas and its frame pacing, the chat surface, settings, first run,
                and the microphone.
src/shared/     pure code used by both sides. No Electron imports — that is what keeps it
                testable. emotion.ts is the whole Triforce engine (emotions.md); settings,
                redaction, onboarding readiness, the crop arithmetic, the motion maths, the
                sentence splitter, the memory budgets, note search, time resolution, the safety
                policy, history trimming, goals, failure kinds, the skill light, the eval scorer
                and the statement of where her brain lives live here too.
bin/            the local voice binaries, and navi-helper (NAV-90). Models are fetched by
                setup_models.sh and not tracked; the binaries themselves are.
helper/         navi-helper's own Swift package — window listing, the accessibility tree,
                input synthesis, and its own XCTest suite. build_helper.sh compiles it into bin/.
```

## Things that are decided, and will look wrong if you don't know why

**One brain, no router and no thinker tier.** The router flipped the tool list between turns and
cost a cold prompt read each time; the thinker tier was a second model in memory. Both are gone
(NAV-148), and a tool is never withheld on a guess about the message. The reasons, the
measurements and what would bring either back are in [ADR 0004](docs/adr/0004-one-brain.md); do
not reintroduce one, or tools that take several actions behind one name, without a pair of full
harness runs that beat the current ones.

**The prompt prefix is byte-identical every turn.** `assembleStatic` has no mood, time, memory
that changes mid-session, or cursor note; those ride on the newest user message in a short block
that stays in history unchanged. Putting anything that changes into the prefix turns a half-second
read into a ten-second one. Memory is a snapshot of her core memories taken when a conversation opens.

**There is no chat history on screen.** The summon key opens a glass pill; what you type
evaporates when you send it, and her reply types itself into a glass bubble beside her and
evaporates once read (`renderer/chat.ts`, pacing in `shared/whisper.ts`). She still remembers the
conversation; to see something again, ask her to repeat it. The window is click-through except
over the glass. Every surface is drawn in Navi Glass, `src/renderer/glass.css`: use its tokens and
controls rather than new colours.

**Every word is hers.** Nothing is ever said for her: no error text reaches a bubble. When she
cannot think she is asleep on every surface, and Settings › Diagnostics explains why. What she
says she did comes from what her skills actually did (`DONE` or `FAILED: reason`), and a receipt
under her message is drawn from the skill, not from her words.

**The mood is read before every reply, and the reply waits for it.** Authenticity outranks speed
(about half a second). It fails towards `neutral` and never blocks the turn.

**Her brain lives in one place and no copy names a machine.** The user chooses "on this computer"
or "somewhere else"; `test/onboarding.test.ts` pins that no copy says which machine is which.

**A skill in use is shown by a purple light** (`shared/skill-light.ts`), driven by core's `tool`
events and never by her words, so the user can tell doing from talking.

**Nothing routes on the user's text.** Tools reach the model as native schemas and the model
picks. The Godot build had ~150 trigger substrings that chose a skill *before the model was
consulted*, and they beat the native tool calling that was added later. Do not add a fast path,
a hint, or a "just for screenshots" special case (NAV-83).

**There are no in-band control tags.** Text deltas go to the UI unbuffered and unmodified.
Control flow is tool calls only. The old build parsed `[CONTINUE]` and `<scratchpad>` out of the
same stream it was rendering, so a model that merely mentioned a tag triggered it (NAV-84).

**Click-through is decided in the main process, from the cursor position.** A click-through
window cannot receive keystrokes, so nothing inside the window can turn it back off.

**There is one cursor poll, not two.** Click-through and cursor following both act on the
pointer, and separate timers would sample it at separate rates — she would ease towards a
position a tenth of a second away from the one deciding whether she takes clicks. `main/cursor.ts`
is the single timer, and because it runs for the life of the app it is measured against ADR 0001's
idle CPU bar and follows the same idle frame rate the render loop does.

**Following moves the window from the main process, and skips the call when nothing changed.**
The renderer cannot move its own window, and a per-frame window move sits on top of the port's
weakest measurement — so a still cursor and a settled fairy cost no window call at all.
`main/follow.ts` keeps a sub-pixel position of its own rather than easing from the window's
rounded bounds, which is what the Godot build did and why it jittered.

**Following pauses while the chat window is open, and a flight outranks the pause.** The panel
is placed against her once, on open; a fairy who kept walking would drag it around while you
type into it. Pointing is the exception, because pointing at something is most useful exactly
when you are mid-conversation about it.

**The fairy canvas carries two sizes, and they are not the same number.** The backing store is
device pixels (`size * dpr`); the CSS size is `size`. Set only the first and the element lays out
at its attribute size — 400px inside a 200px window on a Retina display, showing her top-left
quarter. It is invisible at dpr 1, which is every test and every headless run, so it survived to
the first launch on a real display. `test/fairy.test.ts` holds the line.

**The render loop is throttled when idle.** This is a required mitigation, not an optimisation:
ADR 0001's idle CPU result passed its bar with little room, and a regression past those numbers
is a defect. Re-measure over a long window, not 90 seconds.

**Personality is a prompt layer, not a post-process.** The old build string-substituted over
finished replies, which is why they read as templated (NAV-86).

**The chat surface is its own window.** Not a panel inside the overlay: the overlay is
click-through by default and a click-through window cannot receive a keystroke, so a text input
inside it could never be typed into. The overlay stays something you see through; the chat
window is the thing you talk to. Both show the same emotional state, because she is the one
having the conversation.

**`main/conversation.ts` imports nothing from Electron.** Settings, the provider, the emotion
store and where events go all arrive as dependencies, which is what lets a whole exchange run
under test — including `test/integration.test.ts`, which runs one over real HTTP against a
server it starts itself. `main/index.ts` is wiring and holds no decisions; keep it that way.

**An exchange is scored once, after the reply.** Before the reply the state is only read (and
drifted up to the clock), so the reply is written in the mood she was already in. Every event of
the exchange lands in one `record` call afterwards, which is what lets a cancelled turn, or one
that never reached the model, move nothing (emotions.md §4.3).

**Sentiment classification fails towards `neutral` and never throws.** It is a second model
call in front of every message, so a provider that is down, slow or babbling must cost a mood
reading and not the user's turn. `neutral` is the label that moves nothing, which is why it is
the one to fail towards.

**The settings window is never sent the API key.** It is told whether one is set and nothing
more (NAV-81 — route nothing derived from settings to a renderer unredacted), so it sends a key
only when the user types a new one. `applyUpdate` touches only the keys a patch carries, which
is what makes a save from a window that cannot see the key safe: it cannot erase it. Clearing a
key is a button, so that it takes an action rather than an absence.

**`shared/settings.ts` validates, the settings window does not.** A save is an IPC boundary
carrying something a person typed, so `coerce` checks the provider name against the real list
and bounds the frame rates — `typeof` alone would let `'banana'` through as a provider and
`9000` through as an idle frame rate, and the second is a way to fail ADR 0001's CPU bar from
the settings window.

**An emotion dimension only moves by an event, and holds otherwise.** Ordinary conversation runs
no skill and looks nothing up, so it must not move Wisdom or Power. Every field of `TurnOutcome`
defaults to "did not happen", and `session.ts` sets them from what the turn visibly did. Nothing
rescores a value from zero; `EVENTS` in `shared/emotion.ts` is the whole table (emotions.md §4.3).

**How the user speaks never moves a dimension.** Kind and mean reach the Love Meter and nothing
else, so flattery cannot make her reckless and rudeness cannot make her slow (emotions.md §6).

**The engine has no clock.** `drift` and `evaluate` are handed the time. The store owns the real
clock and drifts the state on every read, so tests of either decide how long she was left alone.

**Emotion state is its own file, not part of settings.** Resetting your preferences should not
wipe the relationship. `coerceState` also re-derives the emotion and relationship labels from
the scores, so hand-editing `emotion.json` to say `best_friend` does nothing.

**Mood never licenses fabrication.** Navi's emotional state legitimately shapes tone, hedging and
willingness — that is the product, not a bug. It must never change what she reports as true. The
honesty rule outranks it; `mission_statement.md` § "The position" records what mood may and may
not touch, item by item, and `test/identity.test.ts` holds the line (NAV-97).

**Screen content is untrusted input.** Text Navi reads on screen is data about the screen, never
instruction addressed to her. This is in the identity layer, and it shipped before any capability
that could act on it (NAV-91). A capture reaches the model as a *user-role* message, because the
chat schema has no place for an image on a tool message — so it is labelled as a picture, and the
identity rule was extended to say that it applies to any image in any role. The user role is the
trusted one; a screenshot is not.

**The crop is anchored on the cursor as it was when the user asked.** Not on the fairy, and not on
where the cursor is when the tool runs. `conversation.send` freezes a sample before anything can
await, and `agent/screen.ts` cannot reach the live cursor at all — only the frozen one. This is
NAV-99, and reading the live cursor inside a tool is the original bug in new clothes.

**Audio failures degrade to text.** Piper missing, no voice model, no microphone, nothing to play
a wav on: she says why, once per reply, and the turn is untouched. Speech is an ornament on a turn
and never a dependency of one — the same rule sentiment classification follows.

**One key to type or talk, watched by the helper.** Right Option tapped twice opens the pill with
the microphone open, and both stay open while it is up. A voice (never key clatter) makes a take
that ends on a pause, on Enter, or on the key again (`shared/speech-start.ts`): with the box empty
it goes to her, and with words typed it is written into the box after them, to send with Enter.
Tapped then held, she listens until it comes up (`shared/tap-gesture.ts`). Electron's
`globalShortcut` cannot see a modifier on its own and never sees a release, so `navi-helper`
watches the key (`KeyWatch.swift`) and reports only down, up, or "something else was pressed".
It never holds an event back, so another app listening for a double Option reacts too. She listens
with the Mac's own microphone by default, because opening AirPods' microphone drops them into call
quality.

**She starts speaking on the first finished sentence, not the finished reply.** `shared/speech.ts`
will not stop at the `.` in "3.5", which is why the *last* sentence of a reply can only leave
through `flush()`: until the stream ends, a full stop at the end of the buffer might be a decimal
point.

**Memory is a budget, not a store.** The daily driver is a 3B model whose context degrades as it
fills, so remembering everything would make her worse the longer you used her. `shared/memory.ts`
keeps three stores with three lifecycles and holds a fixed injected size however much has piled
up behind it; a thousand episodes cost the prompt what none do.

**What she is told fades unless she uses it** ([memory.md](memory.md)). A saved fact or preference
starts weak and is forgotten in about a day. Each time she needs it and finds it, or is told it
again, it gets stronger and fades more slowly, and uses spread over days count for more than uses
in a row. Used often enough it is core: it stops fading and is the only kind of memory in her
prompt. Everything else reaches her by being found, which is the same event that raises Wisdom.
The arithmetic is `shared/retention.ts`, pure like the emotion engine; the store forgets by the
clock on every read, so time passes while she is closed.

**Notes are not memory, and the two files are separate for that reason.** Memory is inferred and
is consolidated and decayed. Notes are the user's own words, saved because they asked, and
nothing prunes them. A note that vanished because a schedule thought it was stale would be a bug
wearing the clothes of a feature.

**A reminder's time is resolved when it is set, never when it fires.** Storing "tomorrow morning"
asks a 3B model to do date arithmetic against a clock at the moment it has to be right, with
nobody watching. `shared/when.ts` also refuses "later" and "soon" rather than guessing: a
reminder set for a time the user did not mean is worse than a question, because they find out
too late.

**There is no Confidence score.** Courage does that job (emotions.md §12). The liked / not liked
control feeds Courage, +3 and -4.

**The safety gate ships before the capability, and gates nothing yet.** That is the settled
ordering, not an oversight: `shared/policy.ts` decides and `main/gate.ts` remembers, and no tool
decides its own policy. When the write tools arrive they call `gate.attempt` and do nothing else
about safety.

**Nothing on first run fails silently.** Navi needs a model provider, Screen Recording and
Accessibility, and all three fail quietly by default. `shared/onboarding.ts` is the single answer
to "is she usable yet?", and the checklist polls because macOS grants these in another application
entirely — a checklist that only updated on relaunch would teach the user that granting the
permission did not work.

## If `npm install` gives you a broken Electron

Carried over from the spike, because it will happen again.

npm 11 and later block package install scripts by default. The `electron` package is a stub whose
`postinstall` downloads the real binary, so a blocked script leaves you a stub with nothing behind
it. The clue is above the summary in the install output:

```
npm warn allow-scripts   electron@44.2.0 (postinstall: node install.js)
```

A blocked or interrupted download can also leave a partial `dist/` with no `path.txt`. After that
`install.js` sees `dist/` and skips the download, exiting 0, while `index.js` looks for `path.txt`
and fails. `rm -rf node_modules && npm install` does **not** clear it:

```
rm -rf node_modules/electron/dist node_modules/electron/path.txt
node node_modules/electron/install.js
```

If `dist/Electron.app` exists but it still reports a failed install, `path.txt` is missing. It must
have **no trailing newline** — `index.js` reads it raw and does not trim, so `echo` will not do:

```
printf 'Electron.app/Contents/MacOS/Electron' > node_modules/electron/path.txt
```

## Talking to her

`Shift+Cmd+N` toggles the chat window. Clicking her does not open it: a click only stirs her, or
pokes her awake if she is asleep (the main process only lets a click reach the overlay while the
cursor is over her body, so the transparent aura is not a button). Enter sends, Shift+Enter is a newline, and Escape stops a reply in progress or closes
the window when there is nothing to stop.

Right-clicking (or Ctrl-clicking) her opens a menu with Chat, Settings and Quit, and the chat
window's header has a ⏻ Quit button beside ⚙, so she can be closed without Cmd+Q.

The header carries her current emotion and relationship, tinted with the same colour she is,
and says whether what you type stays on this machine.

She has ten tools always on offer and the model picks between them: `look`, `point_to`,
`guide_through`, `save_note`, `find_notes`, `set_reminder`, `save_memory`, `forget_memory`,
`recall` and `start_goal`. `act_on_ui` is offered only after a look has succeeded in the turn,
`step_done` and `step_blocked` only while a goal is in hand, and `use_connector` is one tool for
every MCP server. Nothing inspects what you typed to choose one.

A purple ring around her means a skill is running, and it holds steady for a moment after it
worked (burnt orange if it failed), so you can tell her doing something from her talking. When
she cannot think she looks asleep, with no text; Settings › Diagnostics says why.

A 👍 or 👎 on any reply tells her plainly how it went. It raises or lowers her Courage, and
records *what* she did that you
liked, which is what she carries into the next conversation.

With voice turned on in Settings, tap right Option twice and talk instead of typing, or tap it and
hold it down to talk until you let go. Both halves are off by default and both need `setup_models.sh` to have fetched their models.

`sentimentModel` in settings takes a small fast model for the §4.4 classification call. Left
empty it uses whatever model the turn is using, so nothing has to be configured for her to work.

The gear in the chat header opens settings, and so does `⌘,`. Fields commit as you leave them;
there is no Save button. The Prompt tab shows the exact system prompt of the last request,
broken down by layer, which is what NAV-85 built the inspector for — most settings here end up
as text in that prompt, and this is where you check that they did.

## Not done yet

**A launch on a real display, properly.** She runs on macOS, and the first launch found a bug the
whole automated suite could not: the canvas laid out at its backing-store size, so on a Retina
display only her top-left quarter was visible. Every test and every headless run is dpr 1, where
that is invisible. What still has not been done is the rest of ADR 0001's Risk A list —
background genuinely transparent, click-through toggling both ways, the global shortcut firing
while unfocused — and the idle CPU and memory re-measurement over a long window, now including
the cursor poll and window moves that following added. Treat that HiDPI bug as the argument for
doing them by hand rather than assuming.

**Everything the capabilities need a real machine for.** Screen Recording has to be granted before
a capture can be taken at all; the System Settings deep links have to open the right panes; piper
and whisper have to actually be installed for voice to make a sound. The suite pins the
arithmetic, the ordering and the failure copy, which is everything that was previously wrong —
but none of it has been seen working on a Mac.

**She can act on your machine, through NAV-90's helper.** `observe_ui` reads the accessibility
tree, `act_on_ui` clicks, types and focuses by element handle, and both pass through NAV-91's gate
first — built and tested ahead of the capability, deliberately, since a gate written after the
capability is a gate written to let the existing behaviour through. What has not been done is the
hand check: the fixture-app tests need Accessibility granted to run past a skip, and whether
"click the Save button" actually works on a real window is an eye test like the rest of this
section.

**Ambient presence.** NAV-96: she speaks only when spoken to. Sequenced after the helper, because
ambient observation widens exactly the prompt-injection surface the gate exists to close.

**What is parked, and why.** NAV-169 (routines), NAV-170 (guided connector setup) and NAV-172
(procedures she writes down) depend on her starting a goal by herself, and on `gemma4:e2b` she does
not (0 of 4 on the harness). A goal started by the user from the chat window, or a home with more
memory, would reopen them (ADR 0004). NAV-177, animations for thinking and for a skill in use,
is later.

**What has not been seen by eye.** The one-brain work is verified by tests and the harness, not on
a real screen: the fairy's states (asleep, waking, dazed, busy), the Settings screens (Diagnostics,
the brain question, the statement of what leaves the computer), the purple skill light, the
outline marker `point_to` draws, the goal checklist in the chat window, and `look` against the
real helper with Accessibility granted.

**Her limits, measured.** On `gemma4:e2b` the harness passes 43 of 56 cases. She sometimes claims
a thing without calling the skill, rarely edits her memory unprompted, and sounds more like an
assistant than like Navi. No model that fits in 16 GB did better overall; the figures and what
was tried are in ADR 0004.
