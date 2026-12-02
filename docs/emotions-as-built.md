# Navi's emotions, as built (1 December 2026)

This describes what the code does today. It is a description, not a proposal. The design is
`emotions.md`; where the two differ, this file says what runs. Section references (§) are to
`emotions.md`.

The deterministic part of the design is built. Three parts are not, and are listed under
"Not built yet" below.

## Where the code is

| What | File |
|---|---|
| The engine: state, event table, hold band, drift, emotion map, intensity, tint | `src/shared/emotion.ts` (pure, no I/O, no clock) |
| The read before each reply | `src/agent/sentiment.ts`, prompt in `src/prompt/sentiment.ts` |
| What a turn feeds the engine | `src/agent/session.ts` (the `outcome` object) |
| When the engine is called | `src/main/conversation.ts` (after the reply, and on liked / not liked) |
| Saving the state, and the clock | `src/core/stores/emotion-store.ts` → `emotion.json` in the data directory |
| How mood reaches the model | `src/prompt/builder.ts` (`emotionNow`, `feelingGuide`, `emotionBody`) |
| The floating emoji | `src/shared/emoji.ts` |
| Goals feeding Power | `src/shared/goals.ts` (`goalOutcome`) |
| A new connector feeding Power | `src/core/queries.ts` (`mcp:save`) |
| Tests | `test/emotion.test.ts`, `test/core-stores.test.ts`, `test/conversation.test.ts`, `test/session.test.ts`, `test/approval.test.ts`, `test/prompt.test.ts`, `test/emoji.test.ts` |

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
| The message was clear | +1 | the read |
| Clear, and her last reply ended on a question | +3, replacing the +1 | the read, and her last reply ending in "?" |
| The message was vague | −2 | the read |
| Liked | +3 | the 👍 control |
| Not liked | −4 | the 👎 control |
| Corrected, and the last turn was not a knowledge answer | −4 | a phrase list on the user's message |

**Wisdom**

| Event | Change | How it is detected |
|---|---|---|
| She looked something up and found it | +3 | `recall` or `find_notes` returned something |
| She saved what she was told | +2 | `save_memory` or `save_note` worked |
| She looked and found nothing | −2 | `recall` or `find_notes` returned its empty message, and no lookup that turn found anything |
| She hedged | −3 | a phrase list on her reply |
| Corrected, and the last turn was a knowledge answer | −4 | a phrase list on the user's message |
| She answered a knowledge question plainly | +1 | only when `needsKnowledge` is true, which nothing sets yet |

**Power**

| Event | Change | How it is detected |
|---|---|---|
| A connector was added | +5 | `mcp:save` grew the connector list |
| A goal finished | +3 | goals |
| A skill ran and worked | +2 | any skill other than the memory and notes ones; once a turn however many ran |
| A skill failed, or a goal step was blocked | −3 | once a turn however many did |
| The turn hit the round-trip ceiling | −3 | the loop |
| She said she can't | −4 | a phrase list on her reply |

A turn's "last turn was a knowledge answer" is true when that turn looked something up or hedged.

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

**Before the reply.** The read classifies the user's message as kind / mean / neutral and
clear / vague, with a 2.5 s timeout. The state is loaded (which drifts it to now) and sent to the
surfaces. Nothing is scored. The reply is written with this state.

**After the reply.** One call scores the whole exchange: the read's clarity and manner, plus what
`session.ts` saw (lookups, saves, skills, the ceiling, hedging, "can't", a correction, whether her
reply ended on a question) and what goals changed. When the read failed, timed out, or answered
with neither word, there is no clarity event and manner is neutral.

**On 👍 or 👎.** Courage +3 or −4. What is remembered about the last turn is left alone.

**When a connector is added.** Power +5.

## What the model is told

- Every turn, in the per-turn block on the newest message: "You are feeling {a little afraid}.
  {tone line} Relationship: {level}." The tone lines are the eight in §8. The block is still the
  one-line `(RIGHT_NOW: … :RIGHT_NOW)` form from NAV-173, not the multi-line layout drawn in §8.
- Once, in the static prompt: what each relationship word means, what each emotion says she is
  short of (generated from the engine's emotion map), and to let the feeling colour her tone.
- The presence/judgement call gets the long form, with the numbers and High/Low.

That is the whole of how mood affects her replies: tone guidance in the prompt. Nothing in the
code withholds a skill or changes behaviour by emotion.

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

1. **The two new read answers (§4.2).** The read returns clarity and manner only. `TurnOutcome`
   has optional `needsKnowledge` and `needsSkill` fields for them. Until something sets them,
   Wisdom is judged only on turns where a memory or notes skill ran, she hedged, she saved
   something, or a fact was corrected; Power only on turns where a skill ran or failed, a goal
   moved, the ceiling was hit, a connector was added, or she said she can't. When the fields are
   set: `false` stops her own wording ("I don't know", "I can't") counting on that turn;
   `needsKnowledge: true` lets a plain answer earn +1; `needsSkill: true` with no skill attempted
   costs −4.
2. **The behaviour lines (§7).** No per-turn instruction is added by mood.
3. **The manner reaction and record (§6).** A kind or mean message moves the Love Meter and
   nothing else: no emoji, glow or dim, no "They were just kind to you." line, and no remembered
   record of manner.

Also not built: the emoji when intensity steps up (§9.2), and the build stamp that resets her on
a redeploy (§10), which is separate work and is stored outside the emotion state.

## The trace that started the audit, replayed

Start: Courage −2 (Low), Wisdom 1 (High), Power −1 (High). That is fear. This is a test in
`test/emotion.test.ts`.

"You're pretty cute" — read as kind, clear.
- Courage −2 + 1 = −1, still Low. Wisdom and Power have no event.
- Fear holds. Love +3.

"Hmm. actually i think you're pretty silly" — read as mean, and clear or vague.
- Courage −1 + 1 = 0, or −1 − 2 = −3. Either way still Low. Wisdom and Power have no event.
- Fear holds. Love −4 or −7.
