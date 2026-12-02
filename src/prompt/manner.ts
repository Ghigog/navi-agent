/**
 * How the user speaks to her, as one short sentence or two in the per-turn block (emotions.md §6).
 *
 * Two things can be said: the reaction to this message ("They were just kind to you." / "That
 * stung."), and the remembered manner ("They are usually warm with you, and short today.").
 *
 * When both apply, the reaction comes first and the record shrinks to what they are usually
 * like: "They were just mean to you. They are usually warm." Their mood now is left out, because the reaction is
 * already the freshest reading of it. That keeps the worst case within `MANNER_MAX_CHARS`.
 *
 * Nothing is added when the message was neutral and both words are "even", which is most turns.
 */

import type { MannerNow } from '../shared/manner.js';

/**
 * 13 tokens: the most this may add to a block that is read every turn and kept in history. The
 * block without it is at most 47 tokens, and the two together must stay within 60 (§8).
 */
export const MANNER_MAX_CHARS = 52;

const REACTION = { kind: 'They were just kind to you.', mean: 'They were just mean to you.' } as const;

/** "Good" is said as "kind today": it is their manner she is told about, in the fewest words. */
const MOOD_TODAY = { good: 'kind today', short: 'short today' } as const;

export function mannerLine(m: MannerNow): string {
  if (m.tone !== 'neutral') {
    return m.like === 'even' ? REACTION[m.tone] : `${REACTION[m.tone]} They are usually ${m.like}.`;
  }
  if (m.like !== 'even' && m.mood !== 'even') return `They are usually ${m.like} with you, and ${MOOD_TODAY[m.mood]}.`;
  if (m.like !== 'even') return `They are usually ${m.like} with you.`;
  if (m.mood === 'good') return 'They are kind to you today.';
  if (m.mood === 'short') return 'They are short with you today.';
  return '';
}
