/**
 * The remembered manner (emotions.md §6): a running record of how the user speaks to her.
 *
 * She is a pet, so repeated praise or repeated abuse shapes how she sees the person. It never
 * touches Courage, Wisdom or Power; this module does not import the engine's state at all.
 *
 * The record is the tone of each of the last 50 scored messages, oldest first, one letter each
 * (`k` kind, `m` mean, `n` neutral). Two words are read from it by counting:
 *
 *   What they are like, over the last 50: warm when kind messages outnumber mean ones by 5 or
 *   more, harsh when mean ones outnumber kind by 5 or more, otherwise even.
 *
 *   Their mood now, over the last 5: good when kind outnumber mean by 2 or more, short when
 *   mean outnumber kind by 2 or more, otherwise even.
 *
 * A margin rather than a share, so one stray message never names a person and a new Navi, with
 * an empty record, sees everyone as even. Pure: no I/O and no clock.
 */

import type { Sentiment } from './emotion.js';

/** "About the last 50 messages" and "about the last 5" (§6). */
export const LIKE_WINDOW = 50;
export const MOOD_WINDOW = 5;

/** How far kind must lead mean, or mean lead kind, before the word stops being "even". */
export const LIKE_MARGIN = 5;
export const MOOD_MARGIN = 2;

/** Tones, oldest first, one letter each. At most `LIKE_WINDOW` long. */
export type MannerRecord = string;

export const EMPTY_MANNER: MannerRecord = '';

export type Like = 'warm' | 'even' | 'harsh';
export type Mood = 'good' | 'even' | 'short';

/** What the per-turn block is told: this message's tone, and the two words with it counted in. */
export interface MannerNow {
  tone: Sentiment;
  like: Like;
  mood: Mood;
}

const LETTER: Record<Sentiment, string> = { kind: 'k', mean: 'm', neutral: 'n' };

/** The record with one more message on the end, and the oldest dropped past the window. */
export function noteManner(record: MannerRecord, tone: Sentiment): MannerRecord {
  return (record + LETTER[tone]).slice(-LIKE_WINDOW);
}

/** Kind messages minus mean ones in the last `window` of the record. */
function lead(record: MannerRecord, window: number): number {
  let net = 0;
  for (const letter of record.slice(-window)) net += letter === 'k' ? 1 : letter === 'm' ? -1 : 0;
  return net;
}

export function likeOf(record: MannerRecord): Like {
  const net = lead(record, LIKE_WINDOW);
  return net >= LIKE_MARGIN ? 'warm' : net <= -LIKE_MARGIN ? 'harsh' : 'even';
}

export function moodOf(record: MannerRecord): Mood {
  const net = lead(record, MOOD_WINDOW);
  return net >= MOOD_MARGIN ? 'good' : net <= -MOOD_MARGIN ? 'short' : 'even';
}

/**
 * What she is told on a turn: the tone of the message in front of her, and the two words read
 * with that message already counted. The record itself is saved only once the exchange is scored.
 */
export function mannerNow(record: MannerRecord, tone: Sentiment): MannerNow {
  const withThis = noteManner(record, tone);
  return { tone, like: likeOf(withThis), mood: moodOf(withThis) };
}

/**
 * A saved record, read back. Anything that is not a string of the three letters (a file from
 * before the record existed, or a damaged one) is an empty record.
 */
export function coerceManner(stored: unknown): MannerRecord {
  return typeof stored === 'string' && /^[kmn]*$/.test(stored) ? stored.slice(-LIKE_WINDOW) : EMPTY_MANNER;
}
