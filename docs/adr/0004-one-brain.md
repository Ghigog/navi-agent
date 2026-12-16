# ADR 0004 — One brain, kept warm

- **Status:** Accepted
- **Date:** 2026-12-01
- **Ticket:** NAV-164 (the work is NAV-146 to NAV-177, backlog section 8)
- **Builds on:** [ADR 0002](0002-core-and-surfaces.md) (navi-core is her brain, and the desktop, Telegram and Android are surfaces of it)
- **Design and risk assessment:** [`docs/proposal-one-brain.md`](../proposal-one-brain.md). Its risk numbers (R1 to R21) are cited below.

## Context

Until 30 November 2026 Navi chose between two brains. A router decided before each turn whether
the message wanted tools; a chat turn sent none and a tools turn sent eleven; a thinker tier
existed for the harder ones. The idea had already been tried and retired once (NAV-59). It
came back, and it failed in use: she was slow, flat, and sometimes wrote a tool call out as text.

The cause was not the number of models. It was how she was called, measured on the owner's M1 Air
(16 GB, Ollama 0.40.2, a 1,640-token system prompt, proposal § "Why she doesn't work today"):

| Situation | Time to first token |
| --- | --- |
| Prompt not cached | 10.5 s |
| Same prompt prefix as last turn | 0.24 s |
| Only the last few tokens of the system prompt changed | 2.6 s |

Prompt reading, at about 200 tokens a second, is the whole cost; generation is fine at speaking
length. Five things in the code each forced the slow path: the mood was written into the middle of
the system prompt; the router flipped the tool list between turns; Ollama's `/v1` endpoint gave
the app a 4,096-token window and cut overflow from the top, which is her identity; the model
unloaded after five minutes; and two side calls ran before every reply. A router that saved
time was the most expensive thing in the turn.

## Decision

**One model, kept warm, always offered its tools.** The router and the thinker tier are deleted
(NAV-148). Everything below follows from keeping the prompt cache intact.

### 1. A cache-stable prefix and a one-line turn block

- **The static prefix never changes during a session.** `assembleStatic` (`src/prompt/builder.ts`)
  renders identity, the rules, the standing instructions, the abilities she lacks and a frozen
  snapshot of her memory. It is a pure function of the personality, the offered tool names and the
  user's own prompt: no mood, no time, no cursor note (NAV-147). The tool list is in the same
  position every turn.
- **What is true of this moment rides on the newest user message.** `turnContext` is one fenced
  block with the time, her mood as a tone line, and a recalled line or a cursor note when there is
  one. It stays in history verbatim, because rewriting it would invalidate the cache from that
  point, and it is never shown to the user. It was aimed at 60 tokens or fewer (NAV-150); an active
  goal is one line (NAV-166).
- **Ollama's native `/api/chat`**, so the app sets `num_ctx` (8,192), `keep_alive` (30 minutes) and
  thinking off (NAV-146). Hosted providers keep the OpenAI-shaped path.
- **History is trimmed in blocks**, 40 messages down to 20, or when the last prompt passes 75% of
  the window, and only after a reply (NAV-149).
- **She is warmed on launch, on wake and after a settings change**, local providers only, so the
  cold read is paid before the first message (NAV-151).
- **Ten model-facing tools, plus two that appear when needed.** `look`, `point_to`, `save_note`,
  `find_notes`, `set_reminder`, `save_memory`, `forget_memory`, `recall`, `guide_through` and
  `start_goal` are always offered (the tool list in `eval/results/gemma4-e2b-2026-12-01-7.json`).
  `act_on_ui` is withheld until a look has succeeded in the turn (NAV-174); `step_done` and
  `step_blocked` are offered only while a goal is in hand; `use_connector` is one tool for every
  MCP server (NAV-162). They route to the old names underneath, so the safety policy, the audit log
  and the protocol are untouched (NAV-154, R7).

### 2. A mood read before every reply

The message is classified first, in a second small call, and the reply is written in the mood
the message put her in (NAV-150, `src/agent/sentiment.ts`). The reply always waits for it. The
only way it proceeds without a reading is the reading failing, which fails towards `neutral`.

### 3. What the owner decided

**30 November 2026**

- **Mood is read before she answers, always, because authenticity beats speed.** No budget skips it.
- **No authored failure lines.** When she cannot think she looks asleep: dim, wings folded, no
  bubble, no text, on every surface. Settings holds the diagnosis, with the plain cause, the fix,
  the raw detail and a "Wake her" button. A garbled reply shows nothing; she looks dazed and the
  event goes to Diagnostics (NAV-156, 157, 158).
- **She speaks about actions only from what her skills did.** Every skill result reaches her as
  `DONE` or `FAILED: reason`, her identity tells her to claim only what a result confirms, the
  next turn carries a ledger of what actually ran, and a receipt under her message is drawn from
  the skill, not from her words (NAV-155, 157).
- **Her brain lives in one place and is reached from anywhere.** First run and Settings ask
  "Where does Navi's brain live?" with two answers, on this computer or somewhere else. No copy
  names a machine (NAV-165).
- **She remembers by default, Hermes-style**: a snapshot placed in her prompt once when a
  conversation opens, curated by her with add, replace and remove, and a searchable past. What she
  sees on screen is included. The user is told in plain words where it goes and each way it can
  leave the computer, generated from the real configuration (NAV-165, 171).
- **No cloud favour.** Every skill is handled locally; where she cannot, she says what she would
  need (NAV-163 withdrawn, NAV-167).

**1 December 2026**

- **A few seconds of waiting is fine.** It is "thinking", in character. This is why NAV-153
  went on to try a 7B model, and why NAV-177 asks for animation instead of speed.
- **A skill in use is shown by a purple light**, so the user can tell her doing from her talking.
  Purple is the owner's original colour for actions. It pulses while a skill runs, holds for
  1.8 s after it worked, and burnt orange for 1.8 s after it failed (NAV-176).
- **NAV-169, 170 and 172 are parked.** All three depend on her starting a goal by herself, which
  no model that fits this machine does (below).

## Measurements

All on the owner's M1 Air with Ollama 0.40.2. A results file is under `eval/results/`; "proposal" is
`docs/proposal-one-brain.md`; "NAV-n" is that ticket's Outcome in `backlog.md`.

**Cold against warm.** 10.5 s cold, 0.24 s warm, 2.6 s when only the tail of the system prompt
changed, and `qwen2.5:7b` at 20 s cold and 10 tokens a second (proposal, § "Why she doesn't work
today"). The design probe, with a 2,000-token prefix, read 0.23, 0.32, 0.31 and 0.31 s over a
four-turn conversation (proposal, "Validation probe"). On the built app, a live conversation read
the cold prefix in 12 s before the first message and then answered in 1.2 s (NAV-151); the warm
first word fell from about 3 s to 1.1 to 1.4 s, with the mood call at about 0.55 s and the reply's
read at about 0.5 s. Each call has a floor near half a second however small its prompt, so two
calls per reply will not go under about one second here (NAV-150).

**The twelve-turn cache check** (`gemma4-e2b-2026-11-30-conversation.json`, run on 30 November before the
prefix was halved): prompt read median 768 ms, p90 826 ms, over a 1,000 ms budget with none over;
first token median 806 ms; 20.8 tokens a second. It has not been rerun since the prefix was
halved.

**The prefix.** About 3,000 tokens on 30 November, at the R17 tripwire. NAV-173 measured
3,101 and cut it to 1,458, with the system string going from 6,516 to 1,662 characters
(`gemma4-e2b-2026-11-30-3.json`, `gemma4-e2b-2026-12-01.json`). The frozen memory snapshot made it
1,625 tokens (NAV-171) and the withheld `act_on_ui` made it 1,383 (NAV-174). The latest run's
system string is 2,011 characters with ten tools (`gemma4-e2b-2026-12-01-7.json`); no token
count was recorded for it. Cold first token on `gemma4:e2b` fell from 15.3 s with the large prefix
(`gemma4-e2b-2026-11-30.json`) to 7.1 s (`gemma4-e2b-2026-12-01.json`).

**The harness across the day, `gemma4:e2b`.** Cases passed; counts of 45 to 56 cases grew as
cases were added.

| Results file | Passed | Missed calls | Unbacked claims | False calls | Voice failures | Warm first token, median |
| --- | --- | --- | --- | --- | --- | --- |
| `…2026-11-30-2.json`, all seven merged tools | 23 of 45 | 13 of 22 | 12 of 21 | 1 of 20 | 4 of 10 | 332 ms |
| `…2026-12-01.json`, after NAV-173 | 38 of 45 | 2 of 22 | 1 of 21 | 3 of 20 | 0 of 10 | 519 ms |
| `…2026-12-01-3.json`, with memory tools | 39 of 49 | 5 of 26 | 4 of 25 | 3 of 20 | 0 of 10 | 598 ms |
| `…2026-12-01-5.json`, after NAV-174 | 40 of 52 | 7 of 28 | 6 of 27 | 0 of 20 | 0 of 10 | 550 ms |
| `…2026-12-01-6.json`, same, second run | 40 of 52 | 7 of 28 | 6 of 27 | 1 of 20 | 0 of 10 | 621 ms |
| `…2026-12-01-7.json`, with goals, the current branch | 43 of 56 | 9 of 32 | 8 of 30 | 0 of 20 | 0 of 10 | 691 ms |

`…2026-12-01-8.json` and `-9.json` are not the app's behaviour: they are the temperature experiment
(0.2 and 0.5 instead of the default), 42 and 43 of 56, not kept (NAV-174).

Written-out JSON calls are 0 in every run above. The first token in the last row is slower than in
the first rows, and NAV-175 found part of why: the mood read evicts the reply's cached prefix in
Ollama, so the reply's prompt read is 0.8 to 4 s instead of 0.26 s. That cost is in the app today.

**The bake-off (NAV-153, all on the same harness, 45 cases).**

| Model | File | Passed | False calls | Unbacked claims | Warm first token, median | Tokens/s |
| --- | --- | --- | --- | --- | --- | --- |
| `gemma4:e2b` | `gemma4-e2b-2026-12-01.json` | 38 | 3 of 20 | 1 of 21 | 519 ms | 31.6 |
| `gemma4:e4b` | `gemma4-e4b-2026-12-01.json`, `-2.json` | 34, 33 | 0 of 20 | 8, 10 of 21 | 335, 421 ms | 17.1, 15.8 |
| `qwen3.5:4b` | `qwen3.5-4b-2026-12-01.json` | 29 | 13 of 20 | 1 of 21 | 2,814 ms | 15.6 |
| `llama3.2:3b` | `llama3.2-3b-2026-12-01.json` | 18 | 18 of 20 | 0 of 21 | 6,023 ms | 25.2 |

`gemma4:e4b` ran on its MLX build at about 11.5 GB real with 5 GB of swap (NAV-153). The GGUF
build of it was not tried. Later, once the owner said a few seconds of waiting is fine,
`qwen2.5:7b-instruct` ran on the current branch's 56 cases (`qwen2.5-7b-instruct-2026-12-01.json`):
43 passed, 0 of 20 false calls, 5 of 30 unbacked claims, first token median 1,682 ms (p90
5,961 ms), 7.8 tokens a second, 5.1 GB.

## What this does not do

- **On `gemma4:e2b` the harness sits at 43 of 56** (`gemma4-e2b-2026-12-01-7.json`). It missed
  9 of 32 tool calls and made 8 unbacked claims in 30 cases that required a call. Two of the memory
  failures are specific: she claims to forget without calling `forget_memory`, and in
  `memory-recall-trip` she has invented a remembered trip instead of calling `recall`
  (NAV-171, NAV-174). Fabricating a fact is the one line mood may never cross, and a model this
  size crosses it some of the time; the receipt makes the false claim visible and does not
  prevent it.
- **She does not start goals by herself.** 0 of 4 goal cases pass and `start_goal` is not called
  (`gemma4-e2b-2026-12-01-7.json`, NAV-166). She sets a reminder or looks at the screen instead.
  `qwen2.5:7b-instruct` does no better (0 of 4, NAV-153). She also rarely edits her memory
  unprompted: `save_memory` with `replaces` is not used.
- **No model that fits 16 GB does better overall.** The bake-off found no candidate passing every
  criterion (NAV-153), and the later 7B run totals 43 of 56, the same as `gemma4:e2b`, at about
  a third of the speed. A bigger model does not fix what a 2B model misses.
- **Steering from the mood read was tried and not merged (NAV-175).** Adding the user's ask to the
  read and nudging the reply with a one-line cue took the harness from 43 to 45 or 46 of 56 and
  cut memory misses from 6 to 3, but goals stayed at 0 or 1 of 4, because the read never says
  "goal". Offering only the matching skill was worse, 35 of 56: with one tool on offer she calls
  nothing more often. The read named the right ask 60 of 75 times, and adding the ask made the
  mood read itself worse, tone 22 of 24 down to 19, with polite requests read as kind. About
  fifteen wordings failed to keep both. Authenticity of the mood outranked the gain. The work is on
  branch `worktree-agent-a3bf54789fb53e005`. Lowering the temperature to 0.2 and 0.5 gave 42 and
  43 of 56 against 43 and was not kept (NAV-174).
- **No prompt wording has survived a pair of full harness runs since NAV-174.** Single runs move by
  two or three cases on their own (42 and 43 in `…-8.json` and `…-9.json`, run back to back at the same commit).
- **Her voice passes the checks and is assistant-flat.** Voice failures are 0 of 10 and she no
  longer recites the date or lists her mood words, but she often sounds like a helpful assistant
  rather than like Navi (NAV-173). The harness cannot measure that.
- **Warm first word is not 0.3 s.** The reply's own warm first token is 691 ms median in the
  harness (`gemma4-e2b-2026-12-01-7.json`), and the mood read runs before it by decision (R6).
  NAV-175 measured the read pushing the reply's prefix out of Ollama's cache, so the reply re-reads
  its prompt (0.8 to 4 s against 0.26 s); that is in the app today and not yet fixed. The owner has
  said a few seconds of waiting is acceptable.
- **Not verified by eye on a real screen:** the fairy states (asleep, waking, dazed, busy), the
  Settings screens, the purple light, the outline marker for `point_to`, the goal checklist, and
  `look` against the real helper.
- **Parked:** NAV-169 (routines), NAV-170 (guided connector setup) and NAV-172 (procedures she
  writes down). NAV-177 (thinking and acting animations) is later.

## What would reopen it

**The decision.** Tripwires from the risk assessment (proposal, "Risk assessment"). State on
1 December:

| Risk | Tripwire | Where it stands |
| --- | --- | --- |
| R1 | More than 5% unbacked claims on the harness's `must_call` cases | **Over.** 5 of 30 in the latest run, 1 of 21 at best (`…2026-12-01.json`). Returned to the owner as a choice of model by NAV-153, which found none better. Recorded here, not resolved |
| R2 | Warm prompt read over 1 s per turn in a twelve-turn run | Under: 768 ms median on 30 November. Rerun after any change to the prompt, Ollama or the mood call |
| R7 | Any change to `src/shared/protocol.ts` or the Android tests in NAV-154 | Not touched (NAV-154) |
| R12 | No local model passes the bake-off | Partly: none passes every criterion. The fallback is an online model as her brain, or a stronger home for it, and is the owner's decision |
| R17 | The static prefix over 3,000 tokens | Was 3,101; now under 1,400 on the last token count |
| R19 | Under half of the goal cases reach the right end state | **Over.** 0 of 4. This is why NAV-169, 170 and 172 are parked |

Any of these crossing again, or a new Ollama version that changes cache behaviour, brings the
decision back to the owner rather than the next agent. Bringing back a router, a thinker tier or
multi-action tools is the same decision and needs the same evidence: pairs of full harness runs.

**The parked tickets.** NAV-169, 170 and 172 reopen if a goal can be started without the model's
decision, which the owner named as a goal started by the user from the chat window; or on a
home with more memory that runs a larger model which does start goals, measured on the harness's
four goal cases. The goal machinery (`src/shared/goals.ts`, the checklist, resume on an abilities
change) stays in the code for that.

## Consequences

### What this buys

- A warm turn reads only what is new. The cold read is paid at launch and on wake, behind a visible
  waking fairy.
- She can no longer break herself with a tool list that flips, and the model sees ten plain tools,
  not twenty.
- A broken Navi looks asleep on every surface and says nothing in words that are not hers.
- Her memory is frozen per conversation, which is also what keeps her prompt cacheable.

### Accepted costs

- About half a second a reply goes to reading her mood first, and the read currently evicts the
  reply's cached prefix.
- A failure shows no explanation where it happens; the user has to open Settings.
- She will sometimes claim to have done a thing she did not call a skill for, on a 2B model.
- One model in memory (NAV-59) holds; the two-tier idea is retired a second time, this time with a
  measured reason.

### Discovered constraints

- Ollama keeps one cached sequence per loaded model, so any second call that is not the main
  conversation's own prefix evicts it (NAV-150, NAV-175).
- `gemma4:e2b` reports 1.7 GB loaded for text and 6.4 GB when driven by the app; the gap is Ollama's
  accounting of the memory-mapped file, and the real footprint is about 1.25 GB either way (NAV-153).
- The mood read and the reply are scored separately, and prompt wording changes cannot be decided
  on a single full run (NAV-174).

## Alternatives considered

- **Keep the router and make it faster.** It flipped the tool list and cost a cold read on every flip.
  The misfires it treated came from a truncated prompt and too many tools.
- **A bigger model.** `gemma4:e4b` is about half the speed and made 8 to 10 unbacked claims;
  `qwen2.5:7b-instruct` ties on total at about a third of the speed. Neither starts goals.
- **A cloud model as a favour for hard requests (NAV-163).** Withdrawn by the owner: every skill is local.
- **Steering the reply from the mood read (NAV-175).** Tried and not merged, above.

## Experiment: Claude as her hands (16 December 2026)

Reopened on purpose, as an experiment the owner asked for, and off by default (`claudeHands`). Her
assistant side failed on the real screen with every local model tried (0/11 opening a WhatsApp
chat, misclicks in Slack, no drags, claims of clicks that did not happen), and bigger local models
clicked worse. So her turns stay as above, one local model kept warm, and she is offered one more
tool, `ask_claude`, which hands a single job to Claude Code running headless through the Claude
Agent SDK (`src/agent/claude-hands.ts`). Claude works through her own look and act tools, served
to it as an in-process MCP server, so the gate, the never-act apps and the cards hold for it too;
its own tools are cut to scripts, files and the web, and scripts that would go round her hands are
refused. It is not a router: nothing chooses for her, she calls the tool or does not. Her own
turns still never call a cloud model; a handed job does, and what Claude sees of the screen leaves
the Mac. Whether this stays is decided on its eval numbers (`npm run eval -- --hands`, and the
real-screen trial in `eval/hands-jobs.json`).

The same day, after she was found never to hand over clicks (even with her own clicks withheld,
when she pointed or made tool names up), the setting also has Claude carry out her own
`act_on_ui` and `open_app` with a chat: she still chooses every step; Claude is how it lands.
