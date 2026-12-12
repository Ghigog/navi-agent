# Navi's emotions, as built (1 December 2026)

This describes what the code does today. It is a description, not a proposal. The design is
`emotions.md`; where the two differ, this file says what runs. Section references (§) are to
`emotions.md`.

The deterministic part of the design, the three-word read (§4.2), Courage judged from what she
did (§4.3), the behaviour lines (§7) and how you speak to her (§6) are built. What is not is
listed under "Not built yet" below.

## Where the code is

| What | File |
|---|---|
| The engine: state, event table, hold band, drift, emotion map, intensity, tint | `src/shared/emotion.ts` (pure, no I/O, no clock) |
| The read before each reply | `src/agent/sentiment.ts` (`appraise`, `parseAppraisal`), prompt in `src/prompt/sentiment.ts` |
| What a turn feeds the engine | `src/agent/session.ts` (the `outcome` object), plus what the read adds (`readOutcome` in `src/agent/sentiment.ts`) |
| The behaviour line | `src/prompt/behaviour.ts` (`behaviourLine`, `wantsSearch`, `needsLookup`), chosen in `src/main/conversation.ts` |
| The search made for her on a question | `src/shared/lookup.ts` (`lookUp`), wired in `src/core/main.ts` |
| When the engine is called | `src/main/conversation.ts` (after the reply, and on liked / not liked) |
| Saving the state, and the clock | `src/core/stores/emotion-store.ts` → `emotion.json` in the data directory |
| How mood reaches the model | `src/prompt/builder.ts` (`emotionNow`, `feelingGuide`, `emotionBody`) |
| The remembered manner: the record, its windows and thresholds | `src/shared/manner.ts` (pure) |
| What she is told about manner | `src/prompt/manner.ts` |
| The floating emoji, which one a turn shows, and the glow / dim curve | `src/shared/emoji.ts` |
| Drawing the glow / dim | `src/renderer/fairy.ts` (`react`) |
| Goals feeding Power | `src/shared/goals.ts` (`goalOutcome`) |
| A new connector feeding Power | `src/core/queries.ts` (`mcp:save`) |
| Tests | `test/emotion.test.ts`, `test/sentiment.test.ts`, `test/behaviour.test.ts`, `test/lookup.test.ts`, `test/manner.test.ts`, `test/core-stores.test.ts`, `test/conversation.test.ts`, `test/session.test.ts`, `test/approval.test.ts`, `test/prompt.test.ts`, `test/emoji.test.ts`, `test/fairy.test.ts`, `test/surface-events.test.ts`, `test/android-fairy.test.ts`, `test/telegram-surface.test.ts`, `test/redeploy.test.ts` |

## The state

Saved after every change and kept across restarts.

| Value | Range | Kind |
|---|---|---|
| `courage`, `wisdom`, `power` | −10 to +10 | moved only by events and drift; fractional once drifted |
| `levels` | high / low for each dimension | kept across the hold band, so it is saved |
| `emotion` | one of eight | derived from `levels`, never stored on trust |
| `loveScore` | −1000 to +1000 | cumulative; saved as it stood when they last spoke, and read through `felt` in `src/shared/longing.ts`, which moves it with time apart |
| `relationshipLevel` | one of five | derived from `loveScore` |
| `at` | clock time in ms, or null | when the values were last brought up to the clock |
| `lastTurn` | `askedQuestion`, `knowledge` | what the next turn's events need to know about the last one |
| `hurt` | 0 to 5 | hurts not yet put right: mean messages and hits add one, a kind message, a press of liked or a touch she leaned into takes one off. Above 0, drift and a grudge's easing are held. Saved beside the state |
| `manner` | up to 50 letters, `k` / `m` / `n` | the tone of the last 50 scored messages, oldest first (§6). Saved in the same file, beside the engine's state and not part of it |

There is no Confidence score.

A new Navi is shy (§10): Courage −4 and Low, Wisdom 0 and Power 0 and High, Love 0. That is fear,
"a little afraid", with an empty manner record. `emotion:reset` in Settings returns to this, and so
does a redeploy, which calls the same reset.

## From three numbers to one emotion

Each dimension is High or Low with a hold band (§3.1): it becomes Low at −2 or below and High above
0, and from −2 to 0 it keeps the state it last had.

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
| She went ahead without having to ask | +1 | the read's type was question or request, and she did not have to ask (below) |
| She went ahead, and her last reply asked something | +3, replacing the +1 | the same, and her last reply asked a question |
| She had to ask what was meant | 0 | the read's type was question or request, her reply asked a question, and no skill of any kind ran |
| Corrected after she asked | +1, replacing the −4 | the corrects read, and her last reply asked a question |
| Liked | +3 | the 👍 control |
| Not liked | −4 | the 👎 control |
| Corrected, and the last turn was not a knowledge answer | −4 | the corrects read after her reply (`afterReply` in `src/agent/sentiment.ts`) |

"Her reply asked a question" is a read by her model after the reply (`ASKED_INSTRUCTIONS` in
`src/prompt/sentiment.ts`), asked only when the reply contains a question mark. The phrase lists
that used to decide it (`asksQuestion`, stock questions, offers, echoes) are gone. The read has
not been measured on `gemma4:e2b` yet.

Chat is not judged for Courage at all: replying to a greeting, a compliment or an insult earns
nothing, and a question back at it costs nothing and leaves nothing for the next message to
answer. 👍, 👎 and a correction still count on any turn. When the read failed, Courage is not
judged on the turn either. The read's clarity word is kept in the
outcome and drives nothing.

**Wisdom**

| Event | Change | How it is detected |
|---|---|---|
| She looked something up and found it | +3 | `recall` or `find_notes` returned something, or the app's search on a question found something and it was put on her line (`memory.md`) |
| She looked and found nothing | −2 | `recall` or `find_notes` returned its empty message, and no lookup that turn found anything |
| Corrected, and the last turn was a knowledge answer | −4 | the corrects read after her reply |

The save after the reply (`keep` in `src/main/conversation.ts`, `nudgeTurn` in
`src/agent/summary.ts`, wording `TURN_NUDGE_SYSTEM`): on a turn where she saved nothing herself,
one side-call asks whether the user's message states a lasting fact, like or dislike. Its lines
are written through the same path as `save_memory` and score nothing: a save is not a Wisdom
event.
It is stopped when the next message arrives. `gemma4:e2b` called `save_memory` itself in 0 of 8
tries, so in practice this is the save.

Power Low, on a question or request, adds a line to her block (`missingLine` in
`src/prompt/behaviour.ts`): the first two of `abilityLines`, what she cannot do right now and what
would change it. Order: something she found, then this, then `DONT_KNOW_LINE`. The save after the
reply does not save a fact whose telling words are all on one line of her memory already: when
those words are in what was just said it counts as told again, a use of that memory (`memory.md`).

**Power**

| Event | Change | How it is detected |
|---|---|---|
| A connector was added | +5 | `mcp:save` grew the connector list |
| A goal finished | +3 | goals |
| A skill ran and worked | +2 | any skill other than the memory and notes ones; once a turn however many ran |
| A skill failed, or a goal step was blocked | −3 | once a turn however many did |
| The turn hit the round-trip ceiling | −3 | the loop |
| She told them what went wrong or what she needs | +1 | the told read after her reply, or a call to `ask_permission` / `show_settings`, while a need is unspoken (`src/shared/needs.ts`) |
| Something that had failed now worked | +4 | a skill with an open need ran and worked |

A turn needed a skill when the read's type was request, or when any skill other than the memory
and notes ones ran or failed, whatever the read said.

A turn's "last turn was a knowledge answer" is true when the read's type was question, or the turn
looked something up.

A turn that was cancelled, or never reached the model, is not scored.

### Drift

Each value closes half its distance to a resting point every 6 hours of clock time (§4.4). The
resting point comes from the relationship: nemesis −4, enemy −2, acquaintance 0, friend +3,
best friend +5. Within 0.05 of the resting point a value lands on it.

The store applies drift on every read and before every scoring, from the saved timestamp, so it
carries on while the app is closed. The Love Meter does not drift toward a resting point, but time apart moves it: `felt` and `reunite` in `src/shared/longing.ts`, applied by `src/core/stores/emotion-store.ts` (`load` shows what she feels now; the first scored exchange after a gap settles it). `usualMs` and `leftMood` are saved beside the state. The read on return is `wasAnnounced` in `src/agent/sentiment.ts`. None of the rates has been tuned on real use.

With the hold band this gives: an acquaintance's Low dimension drifts to 0 and stays Low until
an event lifts it above 0; a friend's recovers on its own in under a day; an enemy's High dimensions
fade to −2 and turn Low.

## How you speak to her (§6)

The read's tone word (kind / mean / neutral) does three things. Kind touches none of Courage,
Wisdom or Power. Mean hurts: Courage −3 and Power −3 (`stung`, `helpless` in `EVENTS`), and one
more hurt held in `hurt` beside the state (`src/shared/hurt.ts`, emotions.md §6 "Being hurt"). A
hit costs Wisdom −3 (`bewildered`) through `wasHit` on the store, Courage −3 (`stung`) too while an earlier hurt is held (`hitAgain`), and Power by what she did about it. A read that failed or timed out is asked once more after the reply, with 8 s to answer (`LATE_READ_TIMEOUT_MS`); the reply was written without it, the scoring uses it. If that fails too it counts as neutral.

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

**Before the reply.** The read returns three words for the user's message, with the wording in
§4.2 and a 2.5 s timeout: tone (kind / mean / neutral), clarity (clear / vague) and type
(chat / question / request). Each word is parsed on its own, so a reply with one or two of them
keeps those and defaults the rest to neutral, clear and chat. A reply with none of them, a failure
or a timeout is no reading: neutral chat. The state is loaded (which drifts it to now) and sent to
the surfaces, with the reaction when the message was kind or mean. Nothing is scored and the
manner record is not yet saved. Then the behaviour line is chosen (below) and the reply is
written with this state.

**After the reply.** One call scores the whole exchange: what `session.ts` saw (lookups, saves,
skills, the ceiling), what
goals changed, and what the read adds: manner from the tone word, what the turn needed from the
type word, and whether she had to ask. With no reading, manner is neutral, the turn needed
nothing unless a skill ran, and there is no Courage event. The same call adds the message's tone to the manner record.

**On 👍 or 👎.** Courage +3 or −4. What is remembered about the last turn is left alone.

**When a connector is added.** Power +5.

## What the model is told

- Every turn, in the per-turn block on the newest message: "You are feeling: {a little afraid}.
  Relationship: {level}." Nothing says how to sound (§8). The block is still the
  one-line `(RIGHT_NOW: … :RIGHT_NOW)` form from NAV-173, not the multi-line layout drawn in §8.
- After that, in the same block, at most one short manner line (§6), 52 characters at most. The
  whole block stays one line and within 60 tokens in every mood.
  - A kind or mean message, for that turn only: "They were just kind to you." or "They were just mean to you."
  - Otherwise, when either remembered word is not even: "They are usually warm with you, and short
    today.", "They are usually harsh with you.", "They are kind to you today." (mood good), "They
    are short with you today."
  - When both apply, the reaction comes first and the record shrinks to what they are usually
    like: "They were just mean to you. They are usually warm." Their mood now is left out, because the reaction
    already says it.
  - A neutral message from someone even on both words adds nothing, which is most turns.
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
| any Wisdom | a question | the app searches her memory and notes for the message. If it finds something: "You remember: {what was found}" |
| Wisdom Low | a question | if that search finds nothing: "You don't know." |
| Wisdom High | a question | if it finds nothing, nothing |
| any Power | a request for a skill she lacks | "You can't do this yet.", behind `lacksSkill` in `src/prompt/behaviour.ts`, which nothing sets |

**The search.** Only her core memories reach the model as a snapshot in the system prompt, frozen
when the session opened (NAV-171, `memory.md`); the rest of her facts and preferences, her notes
and the past reach it when she calls `find_notes` or `recall`, or by this search. `lookUp` reads the stores as they are at that moment and matches the
message's keywords (possessives removed, so "sister's" finds "sister") against her facts and
preferences, her notes (`searchNotes`), and session summaries and kept transcripts (`searchPast`).
It returns up to three lines, facts first, then notes, then the past, and matches a fact on the
words of the message that told it as well as its own. What it found is put on one line and cut to
120 characters (about 30 tokens). The search runs on every question, so chat and requests pay
nothing for it. Once the turn is scored, finding something counts as a lookup that found (+3), and
each fact or preference that fitted on the line is marked used, which is what keeps it from fading
(`memory.md`). A turn that is cancelled or never reaches the model marks and scores nothing.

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

On a turn that carries a behaviour line the manner line is left out, so the block stays within
its budget. Apart from these lines, mood and manner affect her replies through tone guidance only. Nothing in the code
withholds a skill by emotion.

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
- Each level comes from its value: Low at −2 or below, High above 0. In between there is
  no saved level, so it takes the old rule's answer (High at zero or more), which is the state she
  was last shown in.
- `confidence` is dropped. An old `serenity` label is ignored; the emotion is derived again.
- There is no timestamp, so drift starts from the first time the state is used.

A file with no `manner`, or one that is not a string of `k`, `m` and `n`, loads with an empty
record.

## Not built yet

1. **A trigger for the can't-do line (§7, Open).** The line and its hook exist; nothing can tell
   before she replies which skill a request needs, so nothing sets the hook.
2. **The go-ahead line for High Courage (§7).** Measured and left out; see above.

## The trace that started the audit, replayed

Start: Courage −2 (Low), Wisdom 1 (High), Power −1 (High). That is fear. This is a test in
`test/emotion.test.ts`.

"You're pretty cute" — read as kind chat.
- No dimension has an event. Fear holds. Love +2.
- She shows 💖, 🥰 or ✨, glows, and is told "They were just kind to you."

"Hmm. actually i think you're pretty silly" — read as mean chat.
- No dimension has an event. Fear holds. Love −5.
- She shows 🥺 or 😞, dims, and is told "They were just mean to you."
