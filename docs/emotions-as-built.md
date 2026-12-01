# Navi's emotions, as built (1 December 2026)

This describes what the code on branch `one-brain` does today, for an audit of Courage, Wisdom and
Power. It is a description, not a proposal. The design it was built from is `emotions.md`; where
the two differ, this file says what runs.

## Why an audit

The owner told her "You're pretty cute". She turned green, showed pain and a broken heart. Then
"actually I think you're pretty silly" turned her blue (sadness) with a blue heart. The mood read
classified both messages correctly (kind, then mean). The wrong-feeling result came from the
scoring rules below. The trace is in the last section.

## Where the code is

| What | File |
|---|---|
| The engine: state, scoring, emotion map, tint | `src/shared/emotion.ts` (pure, no I/O) |
| The mood read before each reply | `src/agent/sentiment.ts`, prompt in `src/prompt/sentiment.ts` |
| What a turn feeds the engine | `src/agent/session.ts` (the `outcome` object) |
| When the engine is called | `src/main/conversation.ts` (pre-reply, post-reply, approval) |
| Saving the state | `src/core/stores/emotion-store.ts` → `emotion.json` in the data directory |
| How mood reaches the model | `src/prompt/builder.ts` (`emotionNow`, `feelingGuide`, `emotionBody`) |
| The floating emoji | `src/shared/emoji.ts` |
| Goals feeding Power | `src/shared/goals.ts` (`goalOutcome`) |
| Tests | `test/emotion.test.ts`, `test/sentiment.test.ts`, `test/emoji.test.ts` |

## The state

Seven values, saved after every change and kept across restarts. There is no decay over time and
no reset at launch: she starts each session exactly where the last one ended. `emotion:reset` in
Settings is the only way back to neutral.

| Value | Range | Kind |
|---|---|---|
| `courage` | −10 to +10 | a reading of the last turn that touched it |
| `wisdom` | −10 to +10 | same |
| `power` | −10 to +10 | same |
| `emotion` | one of eight | derived from the three above, never stored on trust |
| `loveScore` | −1000 to +1000 | cumulative |
| `relationshipLevel` | one of five | derived from `loveScore` |
| `confidence` | −100 to +100 | cumulative |

A new Navi is all zeroes, which is serenity.

## From three numbers to one emotion

Each dimension is High when it is 0 or more, Low when negative. The pattern picks the emotion:

| Courage | Wisdom | Power | Emotion |
|---|---|---|---|
| H | H | H | serenity |
| H | L | H | happiness |
| H | H | L | boredom |
| L | H | H | fear |
| L | H | L | sadness |
| L | L | H | anger |
| H | L | L | pain |
| L | L | L | oblivion |

So the emotion is a threshold on three signs. A dimension at −1 and one at −10 give the same
emotion. Seven of the eight emotions are negative or flat; the only positive ones need Power high.

## What the user sees

- **Her colour.** Red is Power, green is Courage, blue is Wisdom, each mapped from −10..+10 to
  0..255. The Love Meter sets brightness (45% at −1000, 100% at +1000). Green therefore means
  Courage high with the other two low, which is pain.
- **A floating emoji**, only when the emotion changes from the previous one. One is drawn at random
  from that emotion's pool (pain: 😣 💔 😖 🫤; sadness: 😢 💙 🌧️ 😔; and so on, from emotions.md §9.2).
- **The header of the chat window**: emotion · confidence band · relationship.

## What the model is told

- Every turn, one line in the per-turn block: a short phrase for the emotion ("Quiet and low" for
  sadness, "Strained but pushing on" for pain), the relationship word, and the confidence word.
- Once, in the static prompt: what each relationship word and confidence word means.
- The presence/judgement call gets the long form, with the numbers.

That is the whole of how mood affects her replies: tone guidance in the prompt. Nothing in the
code withholds a skill or changes behaviour by emotion.

## When the engine runs

Three calls per exchange at most.

**1. Before the reply (pre-evaluation).** The mood read classifies the user's message as
kind / mean / neutral and clear / vague, with a 2.5 s timeout; no answer means neutral and clear.
The engine is then called with only the sentiment:

| Sentiment | Dimensions | Love Meter (applied later, in step 2) |
|---|---|---|
| kind | Courage +3, Wisdom +2 | +15 |
| mean | Courage −5, Power −4 | −40 |
| neutral | nothing | 0 |

Her colour and emoji update here, before she answers, and the reply is written with this state.

**2. After the reply (post-evaluation).** The engine is called with the turn's outcome. Each
dimension is scored only if the turn is flagged as relevant to it. A relevant dimension is
**rescored from zero**, discarding its previous value, including the nudge from step 1. An
irrelevant one keeps its value.

*Courage* is relevant only when the user's message is longer than 80 words. Then:
- 5 if the mood read said "clear", −5 if "vague"
- +3 if there are three or more lines of history and memory
- −4 for being over 80 words (always true when this runs)

For any message of 80 words or fewer, Courage is moved only by sentiment.

*Wisdom* is relevant whenever there is any earlier message in the conversation or any line in her
memory snapshot, which is every turn after the first. Then it starts from 0 and:
- "retrieval relevance" is the share of the user's content words (longer than two letters, not
  stopwords) that also appear anywhere in the earlier conversation or her memory snapshot
- 0.8 or more: +6. 0.3 or more: +3. Exactly 0: −5. Between 0 and 0.3: 0.
- −3 if her reply contains a hedging phrase ("I'm not sure", "I don't know", and eleven others)

*Power* is relevant when at least one skill ran this turn, or a goal step was blocked or a goal
finished. Then:
- the turn hit the round-trip ceiling: set to −5
- skills ran and none failed: set to 7
- a skill failed: previous value −4
- (a blocked goal step counts as a failed skill; a goal finished "done" as a success)

If Power is not relevant but the turn hit the ceiling, Power −5 anyway.

A turn that never reached the model (she is asleep: no model, bad key) is not scored at all. A
cancelled turn is not scored either.

**3. On explicit approval** (the liked / not liked control on a reply in the chat window): confidence ±10, nothing else.

## The Love Meter and relationship

After step 2, the Love Meter moves by: the sum of the scores of the dimensions that were relevant
this turn, plus the sentiment adjustment (+15 kind, −40 mean). The move is clamped to ±120 per
exchange.

| Love Meter | Relationship |
|---|---|
| 600 and up | best friend |
| 200 to 599 | friend |
| −199 to 199 | acquaintance |
| −599 to −200 | enemy |
| below −599 | nemesis |

Because Wisdom is relevant on nearly every turn and scores −5 on zero overlap, an ordinary chat
turn with fresh words costs the Love Meter 5 points, and a kind one nets +10.

## Confidence

Separate from the three dimensions and from the emotion. After each scored turn: −2 if the turn
failed or a skill failed, else −2 if the read said "vague", else +1 if a skill succeeded. Bands:
40 and up "assured", −30 and down "unsure", otherwise "steady".

## Things an audit should know

These are observations of the code, not decisions.

1. **Wisdom measures word overlap, not knowledge.** A compliment, a greeting or any new topic has
   no words in common with what came before, so it scores −5 and reads as "she lacks the context
   to answer". Repeating a word from earlier raises it.
2. **Rescoring from zero erases the kind nudge.** A kind message adds Wisdom +2 before the reply;
   the post-reply pass then sets Wisdom from scratch, so the +2 never survives a turn.
3. **Courage barely moves.** Its own scoring needs a message over 80 words, and that branch always
   subtracts 4. In normal chat only sentiment moves it: +3 per kind message, −5 per mean one.
4. **Power only rises when a skill succeeds.** Pure conversation never restores it. After a mean
   message (−4) or a failed skill it stays low until she successfully uses a skill.
5. **Nothing decays.** A bad session weeks ago is where she starts today.
6. **The emotion is a sign pattern.** Small moves across zero flip the emotion; large moves that
   do not cross zero change nothing but the colour.
7. **Happiness needs Wisdom low.** The only route to "happiness" is Courage high, Power high and
   Wisdom negative, which in practice means a successful skill on a turn with no word overlap.
8. **Since NAV-171, memory is a fixed snapshot.** "Retrieval" is no longer a per-turn search, so
   the overlap is measured against the whole conversation plus the snapshot, whatever was asked.
9. **The mood read's clarity word** only reaches Courage on messages over 80 words, and
   confidence. On short messages "vague" costs confidence 2 and nothing else.

## The trace of the owner's two messages

Reconstructed from the saved state after the second message (Courage −4, Wisdom 3, Power −5,
sadness, Love −54) by running the rules backwards. The starting values are inferred, not logged.

Start: Courage −2, Wisdom 0 or more, Power −1. That is sadness, which matches the header in the
owner's screenshot.

"You're pretty cute" — read as kind, clear.
- Before the reply: Courage −2 + 3 = +1, Wisdom +2. Courage is now High.
- After the reply: Wisdom is relevant (there was earlier conversation). Its content words,
  "pretty" and "cute", appear nowhere earlier, so overlap is 0 and Wisdom is set to −5.
- Result: Courage +1, Wisdom −5, Power −1 → High, Low, Low → **pain**. Colour: green. The emotion
  changed, so an emoji from the pain pool appeared: 💔.

"Hmm. actually i think you're pretty silly" — read as mean, vague.
- Before the reply: Courage +1 − 5 = −4, Power −1 − 4 = −5.
- After the reply: Wisdom rescored from zero. "pretty" now appears in the earlier conversation, so
  overlap is at least 0.3 and Wisdom is set to +3.
- Result: Courage −4, Wisdom +3, Power −5 → Low, High, Low → **sadness**. Colour: blue. Emoji from
  the sadness pool: 💙.

Both results follow the rules exactly. The compliment hurt her because of observation 1, and the
insult made her "wiser" because it reused a word.
