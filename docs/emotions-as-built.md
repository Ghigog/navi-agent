# Navi's emotions, as built (1 December 2026)

This describes what the code does today. It is a description, not a proposal. The design is
`emotions.md`; where the two differ, this file says what runs. Section references (§) are to
`emotions.md`.

The deterministic part of the design is built, and so is how you speak to her (§6). Two parts are
not, and are listed under "Not built yet" below.

## Where the code is

| What | File |
|---|---|
| The engine: state, event table, hold band, drift, emotion map, intensity, tint | `src/shared/emotion.ts` (pure, no I/O, no clock) |
| The read before each reply | `src/agent/sentiment.ts`, prompt in `src/prompt/sentiment.ts` |
| What a turn feeds the engine | `src/agent/session.ts` (the `outcome` object) |
| When the engine is called | `src/main/conversation.ts` (after the reply, and on liked / not liked) |
| Saving the state, and the clock | `src/core/stores/emotion-store.ts` → `emotion.json` in the data directory |
| How mood reaches the model | `src/prompt/builder.ts` (`emotionNow`, `feelingGuide`, `emotionBody`) |
| The remembered manner: the record, its windows and thresholds | `src/shared/manner.ts` (pure) |
| What she is told about manner | `src/prompt/manner.ts` |
| The floating emoji, which one a turn shows, and the glow / dim curve | `src/shared/emoji.ts` |
| Drawing the glow / dim | `src/renderer/fairy.ts` (`react`) |
| Goals feeding Power | `src/shared/goals.ts` (`goalOutcome`) |
| A new connector feeding Power | `src/core/queries.ts` (`mcp:save`) |
| Tests | `test/emotion.test.ts`, `test/core-stores.test.ts`, `test/conversation.test.ts`, `test/session.test.ts`, `test/approval.test.ts`, `test/prompt.test.ts`, `test/emoji.test.ts`, `test/manner.test.ts`, `test/fairy.test.ts`, `test/surface-events.test.ts`, `test/android-fairy.test.ts`, `test/telegram-surface.test.ts`, `test/redeploy.test.ts` |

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
| `manner` | up to 50 letters, `k` / `m` / `n` | the tone of the last 50 scored messages, oldest first (§6). Saved in the same file, beside the engine's state and not part of it |

There is no Confidence score.

A new Navi is shy (§10): Courage −4 and Low, Wisdom 0 and Power 0 and High, Love 0. That is fear,
"a little afraid", with an empty manner record. `emotion:reset` in Settings returns to this, and so
does a redeploy, which calls the same reset.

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

## How you speak to her (§6)

The read's tone word (kind / mean / neutral) does three things. None of them touches Courage,
Wisdom or Power. A read that failed or timed out counts as neutral.

**In the moment, before she replies.** On a kind or mean message the emotion event sent before the
reply carries `reaction: 'kind' | 'mean'`. Each surface answers it:

| Surface | Emoji | Glow / dim |
|---|---|---|
| Desktop | one from the kind (💖 🥰 ✨) or mean (🥺 😞) pool, floating by her | her halo, wings and pearl brighten towards white (kind) or drain towards grey (mean): 0.2 s up, 0.5 s held, 0.9 s easing back. Her tint is not changed, so she ends at exactly the brightness the Love Meter gives |
| Android overlay | the same, from the same code | the same, from the same code |
| Telegram | a reaction on the owner's own message: 🥰 for kind, 💔 for mean (Telegram only accepts its own reaction set). Only on a turn started from Telegram | none: there is no body there |

**Remembered.** The store keeps the tone of each scored message, the last 50. A turn that was
cancelled or never reached the model is not counted, and neither is 👍 / 👎 or a new connector.
Two words are read from the record by counting, with the message in front of her included:

| Word | Window | Rule |
|---|---|---|
| What they are like | last 50 messages | **warm** when kind messages outnumber mean ones by 5 or more, **harsh** when mean outnumber kind by 5 or more, otherwise even |
| Their mood now | last 5 messages | **good** when kind outnumber mean by 2 or more, **short** when mean outnumber kind by 2 or more, otherwise even |

**On the relationship.** Kind is +2 to the Love Meter and mean is −5, as below.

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
surfaces, with the reaction when the message was kind or mean. Nothing is scored and the manner
record is not yet saved. The reply is written with this state.

**After the reply.** One call scores the whole exchange: the read's clarity and manner, plus what
`session.ts` saw (lookups, saves, skills, the ceiling, hedging, "can't", a correction, whether her
reply ended on a question) and what goals changed. When the read failed, timed out, or answered
with neither word, there is no clarity event and manner is neutral. The same call adds the
message's tone to the manner record.

**On 👍 or 👎.** Courage +3 or −4. What is remembered about the last turn is left alone.

**When a connector is added.** Power +5.

## What the model is told

- Every turn, in the per-turn block on the newest message: "You are feeling {a little afraid}.
  {tone line} Relationship: {level}." The tone lines are the eight in §8. The block is still the
  one-line `(RIGHT_NOW: … :RIGHT_NOW)` form from NAV-173, not the multi-line layout drawn in §8.
- After that, in the same block, at most one short manner line (§6), 52 characters at most. The
  whole block stays one line and within 60 tokens in every mood.
  - A kind or mean message, for that turn only: "They were just kind to you." or "That stung."
  - Otherwise, when either remembered word is not even: "They are usually warm with you, and short
    today.", "They are usually harsh with you.", "They are kind to you today." (mood good), "They
    are short with you today."
  - When both apply, the reaction comes first and the record shrinks to what they are usually
    like: "That stung. They are usually warm." Their mood now is left out, because the reaction
    already says it.
  - A neutral message from someone even on both words adds nothing, which is most turns.
- Once, in the static prompt: what each relationship word means, what each emotion says she is
  short of (generated from the engine's emotion map), and to let the feeling colour her tone.
- The presence/judgement call gets the long form, with the numbers and High/Low.

That is the whole of how mood and manner affect her replies: tone guidance in the prompt. Nothing
in the code withholds a skill or changes behaviour by emotion.

## What the user sees

- **Her colour.** Red is Power, green is Courage, blue is Wisdom, each mapped from −10..+10 to
  0..255. The Love Meter sets brightness (45% at −1000, 100% at +1000). A kind message brightens
  her briefly and a mean one dims her, then she is back at that brightness.
- **A floating emoji**, one a turn at most (§9.2):
  - a kind or mean message, from its own pool, before she replies. This works on the first
    reading too.
  - her emotion changed, from the new emotion's pool.
  - her emotion is the same and its intensity stepped up, from that emotion's pool. Core sends the
    intensity (0 to 3) with each emotion event.
  - When a kind or mean message and a change land on the same turn, the kind or mean emoji is the
    turn's and the change shows none; it is still seen in her colour and the header. The first
    reading after start-up shows none.
- **The header of the chat window**: emotion · relationship.

## Saved state from before this design

An `emotion.json` without `levels` loads through `coerceState`:

- The three values and the Love Meter are kept.
- Each level comes from its value: Low at −2 or below, High at +2 or above. In between there is
  no saved level, so it takes the old rule's answer (High at zero or more), which is the state she
  was last shown in.
- `confidence` is dropped. An old `serenity` label is ignored; the emotion is derived again.
- There is no timestamp, so drift starts from the first time the state is used.

A file with no `manner`, or one that is not a string of `k`, `m` and `n`, loads with an empty
record.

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

## The trace that started the audit, replayed

Start: Courage −2 (Low), Wisdom 1 (High), Power −1 (High). That is fear. This is a test in
`test/emotion.test.ts`.

"You're pretty cute" — read as kind, clear.
- Courage −2 + 1 = −1, still Low. Wisdom and Power have no event.
- Fear holds. Love +3. She shows 💖, 🥰 or ✨, glows, and is told "They were just kind to you."

"Hmm. actually i think you're pretty silly" — read as mean, and clear or vague.
- Courage −1 + 1 = 0, or −1 − 2 = −3. Either way still Low. Wisdom and Power have no event.
- Fear holds. Love −4 or −7. She shows 🥺 or 😞, dims, and is told "That stung." 
