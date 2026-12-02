# Navi's emotions, as built (1 December 2026)

This describes what the code does today. It is a description, not a proposal. The design is
`emotions.md`; where the two differ, this file says what runs. Section references (§) are to
`emotions.md`.

The deterministic part of the design, the three-word read (§4.2), Courage judged from what she
did (§4.3) and the behaviour lines (§7) are built. What is not is listed under "Not built yet"
below.

## Where the code is

| What | File |
|---|---|
| The engine: state, event table, hold band, drift, emotion map, intensity, tint | `src/shared/emotion.ts` (pure, no I/O, no clock) |
| The read before each reply | `src/agent/sentiment.ts` (`appraise`, `parseAppraisal`), prompt in `src/prompt/sentiment.ts` |
| What a turn feeds the engine | `src/agent/session.ts` (the `outcome` object), plus what the read adds (`readOutcome` in `src/agent/sentiment.ts`) |
| The behaviour line | `src/prompt/behaviour.ts` (`behaviourLine`, `needsLookup`), chosen in `src/main/conversation.ts` |
| The search made for her when Wisdom is Low | `src/shared/lookup.ts` (`lookUp`), wired in `src/core/main.ts` |
| When the engine is called | `src/main/conversation.ts` (after the reply, and on liked / not liked) |
| Saving the state, and the clock | `src/core/stores/emotion-store.ts` → `emotion.json` in the data directory |
| How mood reaches the model | `src/prompt/builder.ts` (`emotionNow`, `feelingGuide`, `emotionBody`) |
| The floating emoji | `src/shared/emoji.ts` |
| Goals feeding Power | `src/shared/goals.ts` (`goalOutcome`) |
| A new connector feeding Power | `src/core/queries.ts` (`mcp:save`) |
| Tests | `test/emotion.test.ts`, `test/sentiment.test.ts`, `test/behaviour.test.ts`, `test/lookup.test.ts`, `test/core-stores.test.ts`, `test/conversation.test.ts`, `test/session.test.ts`, `test/approval.test.ts`, `test/prompt.test.ts`, `test/emoji.test.ts` |

## The state

Saved after every change and kept across restarts.

| Value | Range | Kind |
|---|---|---|
| `courage`, `wisdom`, `power` | −10 to +10 | moved only by events and drift; fractional once drifted |
| `levels` | high / low for each dimension | kept across the hold band, so it is saved |
| `emotion` | one of eight | derived from `levels`, never stored on trust |
| `loveScore` | −1000 to +1000 | cumulative, never decays |
| `relationshipLevel` | one of five | derived from `loveScore` |
| `at` | clock time in ms, or null | when the values were last brought up to the clock |
| `lastTurn` | `askedQuestion`, `knowledge` | what the next turn's events need to know about the last one |

There is no Confidence score.

A new Navi is shy (§10): Courage −4 and Low, Wisdom 0 and Power 0 and High, Love 0. That is fear,
"a little afraid". `emotion:reset` in Settings returns to this.

## From three numbers to one emotion

Each dimension is High or Low with a hold band (§3.1): it becomes Low at −2 or below and High at
+2 or above, and between those it keeps the state it last had.

| Courage | Wisdom | Power | Emotion |
|---|---|---|---|
| H | H | H | happiness |
| H | L | H | curiosity |
| H | H | L | boredom |
| L | H | H | fear |
| L | H | L | sadness |
| L | L | H | anger |
| H | L | L | pain |
| L | L | L | oblivion |

Intensity (§3.2) comes from the lowest value among the Low dimensions: above −5 is "a little
afraid", −5 to −8 is "afraid", below −8 is "very afraid". Happiness has no qualifier. Each emotion
has its own three wordings; pain is "in a little pain / in pain / in a lot of pain" and oblivion
is "a little empty / empty / very empty".

## How the values move

Values move only by the events below. Nothing resets or rescores a value. A dimension with no
event holds. Values are clamped to −10..+10. How the user speaks never moves a dimension.

**Courage**

| Event | Change | How it is detected |
|---|---|---|
| She went ahead without having to ask | +1 | the read succeeded and she did not have to ask (below) |
| She went ahead, and her last reply asked something | +3, replacing the +1 | the same, and her last reply asked a question |
| She had to ask what was meant | −2 | her reply asked a question, no skill of any kind ran, and the read's type was not chat |
| Liked | +3 | the 👍 control |
| Not liked | −4 | the 👎 control |
| Corrected, and the last turn was not a knowledge answer | −4 | a phrase list on the user's message |

"Her reply asked a question" is `asksQuestion` in `src/shared/emotion.ts`: any sentence of the
reply ending in "?" counts, wherever it is, because she usually asks and then adds a sentence
("Fix what, dear? Tell me what needs fixing. 😊"). Two kinds of question do not count: a stock
closing one ("How can I help you today?", "Is there anything else?", "How are you?"), and a
yes/no offer to do a named thing ("Would you like me to write a draft?", "Shall I save that?").
"What would you like me to fix?" is not an offer and counts. On 120 replies from `gemma4:e2b` the
rule found 41 of 42 replies to vague requests and 1 of 78 others, which was her asking to confirm
an email before sending it.

A question back at a greeting or a compliment (type chat) is conversation and costs nothing. When
the read failed, Courage is not judged on the turn at all. The read's clarity word is kept in the
outcome and drives nothing.

**Wisdom**

| Event | Change | How it is detected |
|---|---|---|
| She looked something up and found it | +3 | `recall` or `find_notes` returned something |
| She saved what she was told | +2 | `save_memory` or `save_note` worked |
| She looked and found nothing | −2 | `recall` or `find_notes` returned its empty message, and no lookup that turn found anything |
| She hedged | −3 | a phrase list on her reply; not counted when the read's type was chat or a request |
| Corrected, and the last turn was a knowledge answer | −4 | a phrase list on the user's message |
| She answered a knowledge question plainly | +1 | the read's type was question, and she neither looked anything up nor hedged |

**Power**

| Event | Change | How it is detected |
|---|---|---|
| A connector was added | +5 | `mcp:save` grew the connector list |
| A goal finished | +3 | goals |
| A skill ran and worked | +2 | any skill other than the memory and notes ones; once a turn however many ran |
| A skill failed, or a goal step was blocked | −3 | once a turn however many did |
| The turn hit the round-trip ceiling | −3 | the loop |
| She said she can't | −4 | a phrase list on her reply; not counted when the turn needed no skill |
| The turn needed a skill and none was attempted | −4, the same event | the read's type was request, no skill ran or failed, no goal moved, and she did not have to ask |

A turn needed a skill when the read's type was request, or when any skill other than the memory
and notes ones ran or failed, whatever the read said.

A turn's "last turn was a knowledge answer" is true when the read's type was question, or the turn
looked something up, or it hedged and the hedge counted.

A turn that was cancelled, or never reached the model, is not scored.

### Drift

Each value closes half its distance to a resting point every 6 hours of clock time (§4.4). The
resting point comes from the relationship: nemesis −4, enemy −2, acquaintance 0, friend +3,
best friend +5. Within 0.05 of the resting point a value lands on it.

The store applies drift on every read and before every scoring, from the saved timestamp, so it
carries on while the app is closed. The Love Meter does not drift.

With the hold band this gives: an acquaintance's Low dimension drifts to 0 and stays Low until
events lift it to +2; a friend's recovers on its own in under a day; an enemy's High dimensions
fade to −2 and turn Low.

## The Love Meter and relationship

Each scored exchange moves the Love Meter by the sum of that exchange's event changes, plus +2 for
a kind message or −5 for a mean one. The move is clamped to ±30. The event changes are counted as
the table states them, so help given while a value is already at +10 still counts. A press of 👍
or 👎 is an exchange of its own (+3 or −4).

| Love Meter | Relationship |
|---|---|
| 600 and up | best friend |
| 200 to 599 | friend |
| −199 to 199 | acquaintance |
| −599 to −200 | enemy |
| below −599 | nemesis |

## When the engine runs

**Before the reply.** The read returns three words for the user's message, with the wording in
§4.2 and a 2.5 s timeout: tone (kind / mean / neutral), clarity (clear / vague) and type
(chat / question / request). Each word is parsed on its own, so a reply with one or two of them
keeps those and defaults the rest to neutral, clear and chat. A reply with none of them, a failure
or a timeout is no reading: neutral chat. The state is loaded (which drifts it to now) and sent to
the surfaces. Nothing is scored. Then the behaviour line is chosen (below) and the reply is
written with this state.

**After the reply.** One call scores the whole exchange: what `session.ts` saw (lookups, saves,
skills, the ceiling, hedging, "can't", a correction, whether her reply asked a question), what
goals changed, and what the read adds: manner from the tone word, what the turn needed from the
type word, and whether she had to ask. With no reading, manner is neutral, the turn needed
nothing unless a skill ran, and there is no Courage event.

**On 👍 or 👎.** Courage +3 or −4. What is remembered about the last turn is left alone.

**When a connector is added.** Power +5.

## What the model is told

- Every turn, in the per-turn block on the newest message: "You are feeling {a little afraid}.
  {tone line} Relationship: {level}." The tone lines are the eight in §8. The block is still the
  one-line `(RIGHT_NOW: … :RIGHT_NOW)` form from NAV-173, not the multi-line layout drawn in §8.
- Once, in the static prompt: what each relationship word means, what each emotion says she is
  short of (generated from the engine's emotion map), and to let the feeling colour her tone.
- The presence/judgement call gets the long form, with the numbers and High/Low.

### The behaviour line (§7)

Before the reply the code compares her High / Low levels with the read's type and adds at most one
short line to the end of the per-turn block. Courage is considered first, then Wisdom, then Power.

| Her state | This message | What is added |
|---|---|---|
| Courage Low | any | nothing |
| Courage High | a request | nothing: "Go with your best reading. Don't ask." was measured and left out (below) |
| Wisdom Low | a question | the app searches her memory and notes for the message. If it finds something: "You remember: {what was found}". If it finds nothing: "You don't know this. Say so." |
| Wisdom High | a question | nothing |
| any Power | a request for a skill she lacks | "You can't do this yet. Say what would let you.", behind `lacksSkill` in `src/prompt/behaviour.ts`, which nothing sets |

**The search.** Her facts and preferences reach the model as a snapshot in the system prompt,
frozen when the session opened (NAV-171); notes and the past reach it only when she calls
`find_notes` or `recall`. `lookUp` reads the stores as they are at that moment and matches the
message's keywords (possessives removed, so "sister's" finds "sister") against her facts and
preferences, her notes (`searchNotes`), and session summaries and kept transcripts (`searchPast`).
It returns up to three lines, facts first, then notes, then the past. It writes nothing and marks
nothing as used. What it found is put on one line and cut to 120 characters (about 30 tokens).
The search runs only on a Wisdom Low question, so every other turn pays nothing for it. It does
not score a Wisdom event by itself; her reply is scored as on any other turn.

The block stays one line. With either fixed line it stays within 60 tokens in every mood; a found
line is a bounded extra on the turns that carry it, like the ledger line.

**The go-ahead line, measured and not wired.** On `gemma4:e2b` through the real turn path
(1 December 2026, Courage High, 5 vague requests and 5 clear skill requests, 3 runs each):

| | Without the line | With the line |
|---|---|---|
| Vague requests where she asked | 15 of 15 | 15 of 15 |
| Clear requests where she called the skill | 14 of 15 | 12 of 15 |
| Claims of an action with no skill call | 1 | 2 |
| Wrong skill called | 0 | 0 |

It did not make her ask less, and it cost skill calls on "Remember that my sister's name is
Hannah" (2 of 3 without, 0 of 3 with).

Apart from that line, mood affects her replies through tone guidance only. Nothing in the code
withholds a skill by emotion.

## What the user sees

- **Her colour.** Red is Power, green is Courage, blue is Wisdom, each mapped from −10..+10 to
  0..255. The Love Meter sets brightness (45% at −1000, 100% at +1000).
- **A floating emoji** when the emotion changes, from that emotion's pool in §9.2.
- **The header of the chat window**: emotion · relationship.

## Saved state from before this design

An `emotion.json` without `levels` loads through `coerceState`:

- The three values and the Love Meter are kept.
- Each level comes from its value: Low at −2 or below, High at +2 or above. In between there is
  no saved level, so it takes the old rule's answer (High at zero or more), which is the state she
  was last shown in.
- `confidence` is dropped. An old `serenity` label is ignored; the emotion is derived again.
- There is no timestamp, so drift starts from the first time the state is used.

## Not built yet

1. **A trigger for the can't-do line (§7, Open).** The line and its hook exist; nothing can tell
   before she replies which skill a request needs, so nothing sets the hook.
2. **The go-ahead line for High Courage (§7).** Measured and left out; see above.
3. **The manner reaction and record (§6).** A kind or mean message moves the Love Meter and
   nothing else: no emoji, glow or dim, no "They were just kind to you." line, and no remembered
   record of manner.

Also not built: the emoji when intensity steps up (§9.2), and the build stamp that resets her on
a redeploy (§10), which is separate work and is stored outside the emotion state.

## The trace that started the audit, replayed

Start: Courage −2 (Low), Wisdom 1 (High), Power −1 (High). That is fear. This is a test in
`test/emotion.test.ts`.

"You're pretty cute" — read as kind chat; she did not have to ask.
- Courage −2 + 1 = −1, still Low. Wisdom and Power have no event.
- Fear holds. Love +3.

"Hmm. actually i think you're pretty silly" — read as mean chat.
- Chat cannot count as having to ask, so Courage −1 + 1 = 0, still Low. Wisdom and Power have no
  event. Fear holds. Love −4.
- The test also covers the turn scored as one where she had to ask (a message read as a question
  or request): Courage −1 − 2 = −3, still Low, Love −7.
