/**
 * The session-summary prompt (NAV-93).
 *
 * Prompt text lives in `src/prompt` and nowhere else (NAV-85), including the text of the small
 * side-calls. This one runs when a conversation ends, so its cost is paid once per session
 * rather than once per turn — which is what makes it affordable to ask a local 3B model for
 * something as open-ended as a summary.
 *
 * Written to be dull. A summary that reads as a story is a summary that has invented the parts
 * that were not there, and this text goes on to become something Navi believes about the user.
 */

import { entries as allEntries, snapshotEntries, type Entry, type Memory } from '../shared/memory.js';

export const SUMMARY_SYSTEM = `You are summarising a conversation so it can be remembered later.

Write one or two plain sentences describing what was actually discussed and anything that was
decided. Use the past tense. Name the specific things — files, projects, tools, people — because
those are what make it findable later.

Do not invent anything that is not in the transcript. Do not add feelings, praise, or a closing
remark. If nothing of substance was discussed, reply with exactly: NOTHING

Reply with the summary only. No preamble, no quotes, no labels.`;

/** How much of the exchange the summariser is shown. The tail is the part worth remembering. */
export const SUMMARY_WINDOW = 12;

export function summaryUser(transcript: readonly string[]): string {
  return `Transcript:\n\n${transcript.join('\n')}`;
}

/** The sentinel the prompt asks for when there was nothing worth keeping. */
export const NOTHING = 'NOTHING';

const entryLine = (e: Entry): string =>
  `${e.id}: ${e.kind === 'fact' ? e.text : `They ${e.kind === 'like' ? 'like' : 'dislike'}: ${e.text}`}`;

/**
 * Her snapshot (NAV-171): her core memories of them (memory.md), one line per entry with its id
 * in front, for the static prefix. Rendered once when a session opens and not again until the
 * next, so the prefix stays byte-identical and the model's cache holds. Empty when nothing is core.
 */
export function snapshotBody(memory: Memory): string {
  const { name, entries } = snapshotEntries(memory);
  return [...(name ? [`They go by ${name}.`] : []), ...entries.map(entryLine)].join('\n');
}

/**
 * Everything she holds of them, core or not, in the snapshot's shape. Not for her prompt: for the
 * side-calls that save, which have to see what is already kept to tell new from told again.
 */
export function knownBody(memory: Memory): string {
  const name = memory.relationship.name?.trim();
  return [...(name ? [`They go by ${name}.`] : []), ...allEntries(memory).map(entryLine)].join('\n');
}

/**
 * The end-of-session nudge (NAV-171): one side-call, run when nobody is waiting, that asks
 * whether anything said is worth keeping. Its lines go through the same add/replace path as her
 * own `save_memory`. Dull on purpose, like the summary: what it writes she will believe.
 */
export const NUDGE_SYSTEM = `You keep a short memory of a user: lasting facts about them, and what they like and dislike.

Read the conversation and the memory. For each thing the user plainly said that is worth knowing
next week and is not already in the memory, write one line:
FACT: <one short sentence about them, in the third person>
LIKE: <a few words>
DISLIKE: <a few words>
If the user corrected something in the memory, put its id first, e.g. "f1a2 FACT: <the corrected sentence>".

Use only what the user said. Nothing about the conversation itself, nothing guessed. At most three
lines. If nothing is worth keeping, reply with exactly: NOTHING`;

/**
 * The same question about one message, asked right after her reply. Worded for a single message
 * because the session wording, shown one, kept "Dylan asked for the capital of France". Measured
 * on gemma4:e2b: 25 of 26 (eight facts kept, seventeen of eighteen non-facts left alone).
 */
export const TURN_NUDGE_SYSTEM = `You keep a short memory of a user: lasting facts about them, and what they like and dislike.

You are shown one message the user just sent. If in it the user states a lasting fact about themselves or their life, or something they like or dislike, write one line for each:
FACT: <one short sentence about them, in the third person>
LIKE: <a few words>
DISLIKE: <a few words>
If it corrects something in the memory, put its id first, e.g. "f1a2 FACT: <the corrected sentence>".

Most messages state nothing to keep. A greeting, a question, a request, an offer, a compliment, an insult, or a remark about you or about the world is not a fact about the user. Neither is how they feel today or what they think of this conversation: it will not be true next week. For all of these reply with exactly NOTHING.
Use only what the message says. Nothing already in the memory. At most three lines.`;

export function nudgeUser(memory: string, transcript: readonly string[]): string {
  return `Memory:\n${memory === '' ? '(empty)' : memory}\n\nConversation:\n${transcript.join('\n')}`;
}
