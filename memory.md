# Navi Memory

**Status (2 December 2026):** built, on branch `claude/memory-model-d832cd`. Every number here is a
first guess to tune, and all of them are constants at the top of `src/shared/retention.ts`.

---

## 1. Purpose

Before this, everything saved about you was permanent from the moment it was written, and all of
it sat in her prompt. A passing remark saved by mistake stayed for good and cost her context on
every turn after.

Now what she is told **fades unless she uses it, gets stronger each time she does, and becomes
permanent once she has used it often.** What she keeps is what has turned out to matter, and only
that is always in front of her.

| Stage | What it is | Where it is |
|---|---|---|
| **Working** | The conversation in front of her. Unchanged. | The message history |
| **Short-term** | Something you told her that was saved. Weak, and fading by the clock. | In the store. Reaches her only by being found. |
| **Long-term** | A memory she has used at least once. Stronger, and slower to fade with every use. | In the store. Reaches her only by being found. |
| **Core** | A memory she has used often. It no longer fades. | In her prompt, every turn |

This covers what she was told: **facts, likes and dislikes.** The record of what happened (session
summaries and kept transcripts) keeps its own rule: unread for 90 days, it goes. Notes are yours,
not hers, and nothing fades them.

---

## 2. The rules

**Every memory has a strength that halves every half-life.** Time is clock time. It passes while
the app is closed, the way mood drifts.

**A new memory starts weak.** Half strength, with a short half-life. Never used, it is forgotten in
a little over a day.

**A use puts it back to full strength and lengthens its half-life.** A use is one of:

| Use | How the code sees it |
|---|---|
| She needed it and the app found it | You asked a question, the app's search (`src/shared/lookup.ts`) matched the memory, it was put on her line as "You remember: …", and the turn was scored |
| She needed it and looked it up herself | Her `recall` tool returned it |
| You told her the same thing again | The save after your message came back with something she already holds, and its words are in what you just said |

A search whose turn was cancelled, or never reached the model, is not a use. Neither is the model
repeating her memory back at a message that did not say it, nor the end-of-session save finding
something she already has.

**Uses spread out count for more than uses in a row.** Each use earns credit by how long it has
been since the memory was saved or last used: a quarter straight away, rising in a straight line
to a whole one after 8 hours. The credit sets how much the half-life grows, and it adds up toward
core.

**Core at 3 credit.** Three uses on three days, or twelve in one sitting. A core memory never
fades and is in her prompt from the next session on (the prompt is frozen for the length of a
session, so the cache holds).

**A memory that fades to nothing is removed.** Deleted from `memory.json`, not hidden: nothing can
find it or show it again. The store checks on every read, so one that ran out while the app was
closed is gone when it opens.

**Some things are core at once**, because you put them there on purpose: a memory typed into
Settings, and what you mark liked or not liked. So is everything in a `memory.json` from before
this: it was permanent then and it still is.

**A correction keeps its strength.** A memory replaced with better words (`replaces`) is the same
memory, and carries over how well it was held.

### The tie to Wisdom

`emotions.md` §4.3: being told scores nothing, and Wisdom rises +3 when she needs something and
finds it. That is the same event that strengthens a memory, so the two now move together. Telling
her your name does nothing to either. Asking for it, and her having it, raises Wisdom and makes
the memory last.

Two things had to change for that to hold, because only core memories are in her prompt now:

- **The app searches on every question, at any Wisdom.** It used to search only when Wisdom was
  Low. Otherwise a short-term memory could never reach her while she was confident. "You don't
  know this. Say so." is still said only when Wisdom is Low and the search found nothing.
- **What the app's search hands her counts as found (+3).** It used to count only when she called
  `recall` or `find_notes` herself, which her model rarely does. No number in `emotions.md` moved.

### What it is found by

The model that saves writes its own sentence: "My name is Dylan." was kept as "Dylan is the
user.", which shares no word with "What's my name?". So each memory also keeps the words of the
message that told it (up to 12, beside its trace), and the search matches on those as well as on
the sentence. Told again in other words, it gains those words too.

---

### Tricks: what worked

She is not given a skill for every phrasing of every wish. When a request ends with her tools
having worked and nothing failed, what you asked and what she called is kept
(`src/shared/tricks.ts`):

> For "close all my windows" this worked: close_app(name: all).

The next request that shares most of its words with that one (six tenths of the words either
has) is handed the trick before she replies: "You have done this before. For "close all my
windows" this worked: close_app(name: all)." Unless the trick is confirmed and her Courage is
High, it ends "Maybe it will work again." The
line quotes the request it came from, so she can tell "close Safari" from "close all my windows",
and a request that shares only a verb is not handed it at all. Being handed a trick counts as
needing something and finding it (Wisdom +3).

A trick starts unconfirmed: she did it, but you have not said it was what you wanted. She checks
after doing it, and your answer confirms it or drops it (emotions.md §4.3, "Skills she checks").
If you move on without answering it stays unconfirmed, and she checks again next time. If your
next message corrects one she did without checking, it is forgotten at once. Tricks live in a list of their
own (`tricks.json`, the forty most recently learned or used), so they never crowd what she knows
about you out of her memory. Up to three calls make a trick; a longer run is a task.

Untested on her real model as of 8 December 2026.

### Moments: what she saw

While you are quiet she watches which app you are in, when she may notice activity
(`src/shared/moments.ts`). A stretch of ten minutes or more in one app becomes a moment. On your
first message after an hour or more away from her, her block says what she saw: "While they were
quiet you saw them in Godot for 2 hours (window "player.gd"), then Safari for 20 minutes." It is
said once. At most four are held, for at most a day, in memory only: nothing about what was on
your screen is written to disk.

## 3. The numbers

| Number | Value | Constant |
|---|---|---|
| Strength of a new memory | 0.5 | `START_STRENGTH` |
| Strength after any use | 1 | `FULL_STRENGTH` |
| Forgotten below | 0.05 | `FORGET_BELOW` |
| Half-life of a new memory | 8 hours | `START_HALF_LIFE_MS` |
| Credit for a use straight after the last | 0.25 | `MIN_CREDIT` |
| Gap at which a use earns full credit (1) | 8 hours | `FULL_GAP_MS` |
| What a use does to the half-life | × (1 + 2 × credit), so × 3 at full credit | `HALF_LIFE_GROWTH` |
| Credit at which a memory is core | 3 | `CORE_AT` |
| Cue words kept per memory | 12 | `MAX_CUES` (`src/shared/memory.ts`) |

What those give:

| History | Half-life | Forgotten after |
|---|---|---|
| Saved, never used | 8 h | 27 hours |
| Used once, straight away | 12 h | 2.2 days |
| Used twice in a row | 18 h | 3.2 days |
| Used three times in a row | 27 h | 4.9 days |
| Used once, a day later | 24 h | 4.3 days |
| Used twice, a day apart | 72 h | 13 days |
| Used three times, a day apart | none | never: core |
| Used twelve times in a row | none | never: core |

"Forgotten after" is counted from the last use.

**Budgets.** Core facts are held to the 500 tokens the fact sheet always had. Facts that are not
core have the same again as a stop behind fading, oldest dropped first; a core fact is never
dropped to make room. Likes and dislikes stay at six a side, and over that the oldest one that is
not core goes.

---

## 4. Where it is

| What | Where |
|---|---|
| The engine: strength, fading, a use, credit, core | `src/shared/retention.ts` (pure, no I/O, no clock) |
| Which entry a trace belongs to; forgetting; search; the core-only snapshot | `src/shared/memory.ts` (`traces`, `useEntries`, `fadeMemory`, `searchKnown`, `snapshotEntries`) |
| Forgetting by the clock on every read | `src/core/stores/memory-store.ts` |
| The app's search, and which memories it found | `src/shared/lookup.ts` (`search`) |
| Marking found memories used once the turn is scored; told again | `src/main/conversation.ts` (`used`, `again`, `sift`), wired in `src/core/main.ts` |
| Her own lookup | `recall` in `src/agent/recall.ts`, which now searches facts and preferences before the past |
| Tests | `test/retention.test.ts`, `test/memory-fade.test.ts` |

In `memory.json`, `facts` and `relationship` are as they were. Beside them is `traces`, keyed by
kind and text (`fact:their name is dylan.`), each with `strength`, `at`, `halfLife`, `uses`,
`credit`, `core` and `cues`. An entry with no trace is core, which is how an older file loads.

A redeploy still empties all of it (`emotions.md` §10). Closing and reopening keeps it, less
whatever faded in between.

---

## 5. Measured on her real model

`gemma4:e2b` on local Ollama, 2 December 2026, through the real conversation and stores with the
clock moved by the test.

**One conversation, then a two-day gap.**

| Step | What happened |
|---|---|
| "My name is Dylan." | Saved as "Dylan is the user.", short-term, strength 0.5 |
| "I have a cat called Biscuit." | Saved as "Dylan has a cat called Biscuit.", short-term |
| "What's my name?" (5 minutes on) | Found. Her line carried "You remember: Dylan is the user." She said "Your name is Dylan." Wisdom 0 → +3. Memory: 1 use, half-life 12.3 h |
| "Do you remember my name?" (10 minutes on) | Found again. Wisdom → +5.9. Memory: 2 uses, half-life 18.8 h |
| Two days pass, app reopened | The cat is forgotten and gone from the file. The name is still held, at strength 0.17 |
| "What's my name?" | Found a third time, with a two-day gap: credit 0.53 → 1.53, half-life 56 h |
| "What's my cat called?" | Nothing found. "I don't know what your cat is called." |

**Before the cue words:** the same run found nothing for "What's my name?", because the saved
sentence had no word in common with the question, and after the gap the name was gone too.

**Open: the saved sentence decides whether she uses what she is handed.** In the run above, the
third "What's my name?" was found and handed to her and she still said "You didn't tell me your
name." Asked that question cold with one line handed to her, 6 runs each:

| The line she was handed | Right |
|---|---|
| "Dylan is the user." | 3 of 6 |
| "Their name is Dylan." | 5 of 6 |
| "The user's name is Dylan." | 6 of 6 |

The memory is counted as used either way, because the code sees that it was found and handed
over, not what she made of it. The fix is in what the save writes (`TURN_NUDGE_SYSTEM`), which was
measured at 25 of 26 and has not been touched here.

**Also seen:** the save kept "The user asked for their name." from a question, the one-in-eighteen
mistake `emotions.md` §4.3 records. Under this model it is gone in 27 hours.
