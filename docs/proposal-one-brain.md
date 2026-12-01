# Navi: one brain, kept warm

A product proposal, 30 November 2026. Based on reading the agent loop, router and prompt code,
benchmarks run on the owner's M1 Air (16 GB), and a survey of current local models.

## The short version

Navi is slow and flaky mostly because of how she is called, not only because of which model she
runs. On this Mac a small local model answers in **0.24 s** when its prompt is cached and in
**10 s** when it is not, and today's design defeats the cache on nearly every turn. Fix that and
the two-brain router is unnecessary: one model, always offered its tools, answers "hi" quickly
because nothing has to be re-read.

The proposal is:

1. **One local brain** that does the talking, with a prompt laid out so the cache survives.
2. **The screen is read by macOS, not by the model.** Accessibility and OCR give exact text and
   exact coordinates; the model only chooses among them.
3. **Every word is hers.** When she cannot think she looks asleep; Settings explains why.
4. **Goals she works through honestly**: steps written down, done where she can, stopped and
   named where she can't. Every skill is local.
5. **A small eval harness** picks the model and guards the latency, instead of opinion.

No new hardware is needed for the thing you ranked first, talking to her.

## What she is

Unchanged from the README: a companion first and an agent second. The ranking you gave settles
the trade-offs.

| Rank | Experience | The bar |
| --- | --- | --- |
| 1 | Talking to her | First word in under 1 s, always in her voice, mood visible |
| 2 | "What's this near my cursor?" | Right about what is there, points at the right thing |
| 3 | Notes, reminders, memory | One-step tools work every time |
| 4 | MCP and acting in apps | Works when it works; she may ask for help or decline |

Rank 4 is where a small local model genuinely runs out, and the design says so openly rather
than pretending otherwise. That fits her: she is allowed to say she can't.

## Why she doesn't work today

Measured on this machine with Ollama 0.40.2 and a 1,640-token system prompt.

| Situation | Time to first token |
| --- | --- |
| Prompt not cached (cold) | 10.5 s |
| Same prompt prefix as last turn | 0.24 s |
| Only the last few tokens of the system prompt changed | 2.6 s |
| `qwen2.5:7b` cold, same prompt | 20 s, then 10 tokens/s |

Prompt reading runs at about 200 tokens/s on the M1; generation at 21 to 26 tokens/s for the
3B-class models. Generation is fine for speech-length replies. Prompt reading is the whole
problem. Five things in the current code each force it.

1. **The mood sits in the middle of the system prompt.** `emotionBody` writes the scores into
   "Right now", so the prompt changes every turn and everything after it is re-read.
2. **The router flips the tool list.** A chat turn sends no tools and a tools turn sends eleven.
   Tool definitions sit at the front of the prompt, so each flip is a full cold read. The router
   meant to save time is the most expensive thing in the turn.
3. **The context window is 4,096 tokens.** That is what Ollama's `/v1` endpoint gives the app
   (confirmed with `ollama ps`), and the endpoint has no way to ask for more. Identity is about
   1,300 tokens, the eleven tools are described twice (once in prose by `capabilitiesBody`, once
   as native schemas), then mood, memory and history. This is at or over the limit, and overflow
   is cut silently from the top, which is her identity. This alone explains much of the flat
   personality and the tool calls written out as JSON.
4. **The model unloads after five minutes.** The first message after a pause pays a load plus a
   cold read.
5. **Two side-calls run before every reply** (mood reading and route), on the same GPU the
   reply needs.

Two more are not about speed.

6. **The default model cannot see.** `llama3.2:3b` is text-only, so the sight tools are filtered
   out and screen questions have nothing to work with. It is also a 2024 model with weak tool
   calling.
7. **Raw failures reach the bubble.** `conversation.ts` emits `{type: 'error', message}` and the
   surfaces print it.

## The proposal

### 1. One brain, laid out for the cache

- **Delete the router and the thinker tier.** Tools are offered on every turn. A model does not
  reach for tools on "hi" when its prompt is intact and the tool list is short; the misfires came
  from a truncated prompt and too many tools, and the router treated the symptom.
- **Order the prompt by how often it changes.** Identity and tools first and byte-identical
  every turn. Then history. Mood, recalled memories, the time and the cursor note go last, as a
  short context block attached to the newest user message. A turn then reads only what is new:
  about 100 tokens, half a second.
- **Talk to Ollama's native `/api/chat`** instead of `/v1`, so the app sets `num_ctx` (8,192),
  `keep_alive` (forever while she is running) and thinking off. Hosted providers keep the
  OpenAI-shaped path.
- **Warm her on launch and on wake.** Send the static prefix once when the app starts so the
  first real message is already fast. The fairy can visibly wake up while it happens.
- **Mood is always read before she answers** (owner decision, 30 November: authenticity
  outranks speed), so her reply is written in the mood your message put her in. It is a second
  small model call, about half a second warm, and the reply waits for it.
- **Describe tools once.** Drop the prose copy in `capabilitiesBody`; native schemas are enough.

### 2. Fewer, plainer tools

Small models pick well among five to eight tools and badly among twenty.

- Merge `look_at_screen` and `look_near_cursor` into one `look` with a `where` argument.
- Merge `remember` and `note_preference`; merge `save_note` and `list_notes` into `notes`.
- MCP servers are not dumped into the tool list. She gets one `use_connector` tool listing each
  server in a line; its tools are loaded only for the turn that asks for them.
- Tool arguments are generated under a JSON schema constraint (Ollama's structured output), so
  malformed arguments stop being possible rather than being repaired afterwards.

### 3. The screen is read by macOS

Asking a 3B vision model to read small text and name pixel coordinates is the least reliable
thing she does, and it does not need a model. `navi-helper` already walks the accessibility
tree.

- `look` returns **text**: the element under the cursor, its neighbours, the window title, and
  OCR of the crop from Apple's Vision framework (on-device, tens of milliseconds, added to the
  helper). Each item carries an id and a rectangle.
- `point_to` takes an **id**, never coordinates. The pointing is then exact by construction.
- The image is attached as well only when the model can see and the text came back thin (a
  photo, a chart, a game). Vision becomes the fallback, not the path.

This makes "what's this near my cursor?" work even on a text-only model, and removes the image
tokens (several hundred, uncached) from the common case.

### 4. Every word is hers

Owner decision, 30 November: nothing is ever said for her.

- **When she cannot think** (model unreachable, missing, no key) she is asleep: dim, wings
  folded, not following the cursor, no bubble, no text. Settings has a Diagnostics panel with the
  plain cause, the fix, the raw detail and a "Wake her" button. She retries by herself and wakes
  when the model is back.
- **When a skill fails** the model is working, so she says it herself: every skill result reaches
  her as `DONE` or `FAILED: reason`, and her identity tells her to speak only from those. A
  failure lowers Power, which is where her frustration comes from.
- **When she garbles a reply** nothing is shown; she looks dazed for a moment and the event goes
  to Diagnostics.
- **Receipts:** a small mark under her message when something really was saved or set, drawn
  from the skill running, not from her words.
- Waiting is shown by her body (waking, wing speed, glancing at the screen when `look` runs),
  not by status text.

### 5. Goals: do what she can, stop honestly where she can't

Owner decision, 30 November: no cloud favour. Every skill is local, and a request too big for one
reply becomes a goal she works through in the open. The owner's example, "give me a summary of
all my emails every Friday afternoon":

1. She writes down the goal and its steps (NAV-166). A small model cannot carry a plan in its
   head, so the plan is stored and shown back to her every turn.
2. "I have to connect to your email. Want to help me set this up?" She opens the right place in
   Settings and picks the goal back up when the connection is made (NAV-170).
3. She knows what she lacks, because she is given the list: skills that need setting up, skills
   that do not exist in this version, and things beyond the computer her brain lives on, such as
   "that's too long for me to read here, I'd need more memory" (NAV-167).
4. A blocked step is named, lowers Power, and so frustrates her; then she offers the nearest
   thing she can really do. That offer has to be keepable, which is why reminders learn to repeat
   (NAV-168).
5. Routines themselves are a local skill and are ticketed (NAV-169). Until that lands she offers
   the weekly reminder; after it lands the same request simply works.
6. What she worked out is kept as a procedure she can follow next time (NAV-172).

Cases the example does not cover, each handled in the tickets:

| Case | What happens |
| --- | --- |
| Friday comes and her brain is asleep or the computer is off | Runs once on wake if under twelve hours late; otherwise skipped and noted |
| A week of email is more than she can read at once | She works page by page into a note, and says where she stopped if it is still too much |
| A step needs your approval and you are away | It waits; the routine reports that it is waiting |
| Her plan is wrong | Steps are only ticked on a real `DONE`; a wrong step ends blocked, not falsely done |
| She is in no mood to do it | She may decline. She may not claim to have done it |
| The connector exists but its login has expired | The step needs setting up again, and she says so |

### 5b. Memory, in the manner of Hermes Agent

She already has bounded memory. Three things are borrowed (NAV-171, NAV-172):

- **A frozen snapshot.** What she knows about you is placed in her prompt once when a
  conversation opens and left alone until the next one. This is also what keeps her fast.
- **She curates it herself**: add, replace, remove, with the store telling her how full it is.
- **A searchable past.** Every conversation is kept and she can look things up when you refer to
  something from before, instead of memories being pushed into every turn.

She remembers by default, what she sees on your screen included. First run and Settings state in
plain words where that memory lives and each way it can leave the computer (NAV-165).

### 6. Which local model

Chosen by measurement, not by this document. What is known:

| Candidate | On this M1 | Sees | Notes |
| --- | --- | --- | --- |
| `gemma4:e2b` | 24 tok/s, measured | yes | Already installed. Vision reported weak on fine text, which section 3 makes unimportant |
| `gemma4:e4b` (QAT) | about 9 tok/s, one community figure | yes | Better tools and vision; likely too slow for rank 1 here |
| `llama3.2:3b` | 21 tok/s, measured | no | Today's default; retire it |
| `qwen2.5:7b` | 10 tok/s, measured | no | Too slow |
| A current 4B-class Qwen | untested | varies | Worth one slot in the bake-off |

Starting default: `gemma4:e2b`. It is a 7.2 GB download but `ollama ps` shows 1.7 GB loaded
for text, which leaves room for your work. NAV-153 confirms or replaces it.

### Validation probe (30 November, `gemma4:e2b`, this Mac)

The design was tried before the tickets were written: a 2,000-token static prefix, six merged
tools always offered, mood attached to the newest user message and kept in history.

| Check | Result |
| --- | --- |
| Prompt read per turn, four-turn conversation | 0.23, 0.32, 0.31, 0.31 s |
| Small talk, insult, general knowledge (5 messages) | No tool called on any |
| Screen, reminder, note, calendar (4 messages) | Right tool, valid arguments, on all four |
| "I prefer dark mode, remember that" | **Said she remembered it; called nothing** |

Nine of ten right with no router. The tenth is risk R1 below and the reason NAV-155 exists.
One run, temperature 0, a stand-in prompt: an indication, not a benchmark.

### 7. The harness that decides

A script, not a test suite: about forty fixed messages (greetings, feelings, screen questions,
notes, reminders, a connector task, an insult) run against a model, reporting time to first
token warm and cold, whether a tool was called when it should and not when it shouldn't,
whether arguments were valid, and whether the reply stayed in voice. It needs a running Ollama,
so it stays out of `npm test` and CI. Every model or prompt change is judged by it.

## Hardware

Not needed for talking, screen questions, notes and reminders: the M1 Air does those in under a
second once the cache holds.

It is needed only if you want rank 4, real agent work, to be good **and** offline. That takes a
12B-class model or larger at usable speed, which means a Mac mini with 24 to 32 GB serving
`navi-core`. A CPU-only NUC will not help with inference; it remains fine for what it does now.
Decide this after phase 2, with the harness numbers in hand.

## Order of work

| Phase | What | Result you can feel |
| --- | --- | --- |
| 1 | Native Ollama path with `num_ctx` and `keep_alive`; prompt reordered; router and thinker removed; warm on launch; mood reading off the critical path | "hi" answers in under a second; personality returns |
| 2 | Harness; model bake-off; tool list merged; constrained arguments | Tools stop misfiring; default model chosen on evidence |
| 3 | Asleep when broken, diagnostics in Settings, receipts; waiting shown by the fairy | No JSON, no error text, ever |
| 4 | Accessibility and OCR `look`; point by id | "What's this?" is right and points exactly |
| 5 | `use_connector`; her brain's home; Hermes-style memory | MCP without bloating the prompt; she knows you from the first word |
| 6 | Self-knowledge, goals, connector setup, repeating reminders, routines, procedures | "Summarise my email every Friday" happens, or stops at a named step |

The router and thinker tier were removed on 30 November (NAV-148). Groq stays as an ordinary
provider.

## What this gives up

- NAV-59's "one model in memory" holds; the two-tier idea is retired a second time, this time
  with a measured reason.
- About half a second per reply goes to reading her mood first.
- Offline, she will sometimes stall on multi-step work, and say at which step.
- A failure shows no explanation where it happens; the user has to open Settings.

## Risk assessment

Tickets are NAV-146 to NAV-172 in `backlog.md` § 8. Likelihood and impact are High, Medium or Low.
A tripwire is the observation that should stop the work and bring the decision back to the owner.
R10 belonged to the withdrawn cloud favour and is retired.

| # | Risk | Likelihood | Impact | Handled by |
| --- | --- | --- | --- | --- |
| R1 | She says she did something she did not do | High | High | NAV-155, NAV-157 |
| R2 | The cache behaviour belongs to one Ollama version | Medium | High | NAV-152, NAV-153 |
| R3 | Memory pressure on 16 GB | Medium | Medium | NAV-146 |
| R4 | Battery and heat on a fanless Air | Low | Low | NAV-151 |
| R5 | Trimming history breaks the cache | High | Medium | NAV-149 |
| R6 | The mood reading in front of each reply costs time | Certain | Low | NAV-150 |
| R7 | Renaming tools breaks surfaces, policy or audit | Medium | High | NAV-154 |
| R8 | A sleeping Navi reads as a crashed app | Medium | Medium | NAV-156 to 158 |
| R9 | Screen text: injection and permissions | Medium | High | NAV-159, NAV-160 |
| R11 | Connector work fails on a small model | High | Low | NAV-162 |
| R12 | No local model passes the bake-off | Low | High | NAV-153 |
| R13 | Her brain's home is too slow for a local model | Medium | Medium | NAV-165, NAV-167 |
| R14 | Agents collide on the same files | Medium | Medium | Order table |
| R15 | Model tags and downloads drift | Medium | Low | NAV-153 |
| R16 | The evidence is thin | Medium | Medium | NAV-152 |
| R17 | The prompt still overflows on long sessions | Medium | High | NAV-146, NAV-149 |
| R18 | Voice competes with the model for the machine | Medium | Medium | Left for later |
| R19 | A small model plans badly | High | Medium | NAV-166, NAV-172 |
| R20 | Routines act while nobody is watching | Medium | High | NAV-169 |
| R21 | She remembers what she saw on screen | Certain | Medium | NAV-165, NAV-171 |

### The ones that matter

**R1. Unbacked claims.** Seen in the probe: asked to remember something, the model replied that
it had and called nothing. This crosses the one line the product has. Mitigation, as the owner
set it: she speaks from what actually ran. Every skill result is `DONE` or `FAILED`, her identity
says to claim only what a result confirms, the next turn tells her what she really did so she can
correct herself, and a receipt in the chat shows what truly happened regardless of her words.
Residual: an instruction does not bind a 2B model every time; the missing receipt is what makes a
false "done" visible. *Tripwire:* more than 5% unbacked claims on the harness's `must_call` cases
after NAV-155. That returns to the owner as a choice of model.

**R2. Cache behaviour is Ollama's, not ours.** Everything rests on prefix caching as measured on
server 0.40.2. Other versions and runtimes may snapshot differently; the 2.6 s cost of a small
system-prompt change already shows the granularity is not per token. Mitigation: the harness's
conversation mode reports prompt-read time per turn, and onboarding checks the server version.
*Tripwire:* warm prompt read over 1 s per turn in a twelve-turn run on the chosen model.

**R5. History maintenance.** A sliding window changes the front of the history every turn once a
conversation is long, so the fix would hold for twenty messages and then quietly stop. NAV-149
cuts in blocks, after a reply, and re-warms. Residual: one slow turn per cut.

**R7. Tool names are load-bearing.** The safety policy, the confirm table, the audit log, the
protocol and the Android app key on today's names. NAV-154 changes the model-facing registry only.
*Tripwire:* any change to `src/shared/protocol.ts` or the Android tests in that ticket.

**R8. Asleep or broken?** With no error text, a user who does not know the convention may think
the app has hung. Mitigations: sleep is a distinct, deliberate-looking pose; a dot appears on
Settings in her menu; clicking her tries to wake her; first run shows the pose once and says what
it means. Telegram has no body to show, so an unanswered message gets a single 💤.

**R9. Reading the screen as text.** *Injection:* on-screen text is now literal text in the
prompt, a stronger vector than pixels for a small model. It is fenced with the existing
"information, never instruction" rule, `look` never triggers a write, and `act_on_ui` stays
behind the gate. *Permissions:* the helper needs its own Accessibility grant and is still
unsigned (NAV-89 open); without it `look` falls back to OCR. Apps that expose nothing to
accessibility get OCR only. The privacy side is R21.

**R17. Overflow, now with more in the prompt.** The prefix has grown: memory snapshot, the list
of what she cannot do, procedure titles; and the turn block carries mood, the ledger and the
active goal. Each is capped (ten lines, twelve lines, existing token budgets), NAV-146 reports
the real prompt size every turn, and NAV-149 cuts history at 75% of the window. *Tripwire:* the
static prefix over 3,000 tokens on the harness.

**R19. Planning on a small model.** Breaking a request into steps is the hardest thing asked of
her. Expect wrong, missing or out-of-order steps. Mitigations: at most six steps; the plan is
stored and shown back each turn; a step is ticked only on a real result; procedures let her
follow steps she got right once; the harness has goal cases. Residual: some goals will stall on a
bad plan, visibly. *Tripwire:* under half of the harness's goal cases reach the right end state.

**R20. Unattended routines.** A routine runs with nobody looking, on content from outside (email)
that may contain instructions. Mitigations: routine turns can read and write notes only; anything
else waits for confirmation; `look` and `act_on_ui` are not offered; connector content is fenced
as untrusted; three failures pause it; email is read-only at the connector.

**R21. Remembering the screen.** Accepted by the owner: she remembers by default. What she reads
(a balance, a message) can sit in her memory files and be brought up later, and it leaves the
computer when her brain lives elsewhere, when she thinks with an online model, or over Telegram.
Mitigation is disclosure generated from the real configuration, the existing secure-field and
deny-list rules, and a viewer that can delete.

### The rest

**R3. Memory.** 1.7 GB for the model while loaded, plus Electron, plus whisper and piper when
voice is on. Keep-alive defaults to thirty minutes with re-warm on wake.

**R4. Battery and heat.** Warm-ups are a few seconds of GPU, a handful of times a day.

**R6. Mood reading cost.** Kept in front of every reply by the owner's decision, with no budget
that would skip it. About half a second warm on the M1.

**R11. Connectors.** Two-step calls with nested arguments are hard for a 2B model. She may fail
and say so; goals make the failure a named step.

**R12. Nothing passes.** If no model that runs at speaking speed on the M1 meets NAV-153's bar,
phases 1, 3 and 4 still stand and still help a hosted model. The decision that returns to the
owner is an online model as her brain, or a stronger home for it.

**R13. A slow home.** A home without a graphics chip cannot run the local model at speaking
speed, so there she needs an online model. NAV-165 measures this on the home itself and says so
in plain words; NAV-167 lets her say it too ("I'd need more memory for that").

**R14. Process.** Four tickets touch `conversation.ts`, `loop.ts` and `session.ts` and are
sequenced, not parallel. The leftover work in the tree was resolved on 30 November.

**R15. Drift.** Model tags are mutable and the default is a 7.2 GB download. Onboarding states
the size; results files record the model digest.

**R16. Evidence.** One machine, single runs, a stand-in prompt, and web sources of mixed quality.
The 4,096-token overflow is an estimate from prompt sizes. The Hermes Agent description comes
from secondary write-ups, not its source. NAV-152 replaces the measurements with repeatable ones.

**R18. Voice.** Whisper and piper share the machine with the model. Not measured; left for later
by the owner.

### Reading of the whole

Phase 1 is low risk and high return. Phase 4 carries the injection risk and deserves careful
review. Phase 6 is the most ambitious for a model this size: R19 decides whether goals feel like
a companion trying honestly or like one that keeps getting stuck, and the harness will show which
before much is built on top.

## Decided by the owner, 30 November

- Mood is always read before she answers; authenticity outranks speed.
- No authored failure lines: she sleeps, and Settings explains.
- What she says she did comes from what her skills actually did; a skill that fails is hers to
  report, and to be frustrated by.
- No cloud favour. Skills are local; a big request becomes a goal with named steps.
- She is honest about her limits, including the computer she lives on.
- She remembers by default, the screen included; the user is told where it goes.
- Memory follows the Hermes Agent pattern.
- Her brain lives in one place; the user is never asked to think about which machine.
- Voice latency is left for later.

## Still open

1. Whether to buy a home for her brain that can run her locally, after NAV-153's numbers.
