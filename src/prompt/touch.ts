/**
 * Touch, as she is told of it (emotions.md §14).
 *
 * Her body has already answered (`shared/touch.ts`). This is the part that is hers: one plain
 * line of what was done to her, and two things asked of her own model with her feeling and the
 * relationship in front of it. How she holds herself toward their hand (a one-word read), and,
 * sometimes, what she says.
 *
 * The line gives force, count and duration and never intent. Nothing here says "punched" or
 * "cuddled", and nothing maps a touch to a reaction: whether a knock is an attack or play, and
 * whether a stroke is welcome, is for her to work out from who they are to her and how she feels.
 */

import type { RelationshipLevel } from '../shared/emotion.js';
import type { TouchKind } from '../shared/touch.js';

/** What she has felt and not yet spoken about. */
export interface Felt {
  counts: Record<TouchKind, number>;
  /** How long she was stroked, in all. */
  strokedMs: number;
  /** From the first of these touches to now. */
  overMs: number;
  /** A stroke is still going on. */
  stroking?: boolean;
  /**
   * How hard the hardest of each kind landed: the force the desktop measured, 1 and over is a
   * blow. Absent, the line says "hard" for a hit and nothing for a bump, as it always did.
   */
  hardest?: Partial<Record<TouchKind, number>>;
}

/** How hard a hit was, in words. Every hit is hard; some are much harder. */
export function hitWords(force: number | undefined): string {
  if (force === undefined || force < 1.6) return 'hard';
  if (force < 2.5) return 'very hard';
  return 'as hard as they could';
}

/** How a careless bump landed, in words: '' for an ordinary one. */
export function bumpWords(force: number | undefined): string {
  if (force === undefined) return '';
  if (force < 0.25) return ' lightly';
  if (force >= 0.6) return ' fast';
  return '';
}

const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** "They have knocked into you 6 times in the last few minutes and never slowed down." */
export function feltLine(felt: Felt): string {
  const { hit, bump, stroke, pat } = felt.counts;
  const lines: string[] = [];
  const hard = hitWords(felt.hardest?.hit);
  if (hit > 0) lines.push(hit === 1 ? `They hit you, ${hard}.` : `They hit you, ${hard}, ${times(hit)}.`);
  const how = bumpWords(felt.hardest?.bump);
  if (bump === 1) lines.push(`They knocked into you${how} as they went past and did not slow down.`);
  if (bump > 1) {
    const span = felt.overMs >= 60_000 ? ' in the last few minutes' : '';
    lines.push(`They have knocked into you ${bump} times${span}${how === '' ? '' : `,${how},`} and never slowed down.`);
  }
  if (felt.stroking === true) lines.push('They are stroking you, gently.');
  else if (stroke > 0) {
    const seconds = Math.round(felt.strokedMs / 1000);
    lines.push(seconds >= 2 ? `They stroked you, gently, for ${seconds} seconds.` : 'They stroked you, gently.');
  }
  if (pat > 0) lines.push(pat === 1 ? 'They stopped and touched you, gently.' : `They stopped and touched you, gently, ${times(pat)}.`);
  return lines.join(' ');
}

/**
 * What being touched by this person is to her, by where the Love Meter stands. This is the meter
 * telling her how their hand feels, and it is all it tells her: what she then does about a hit or
 * a stroke, in the mood she is in, is still hers.
 *
 * Without it her model took every gentle touch the same way at every level: a nemesis leaned into
 * a stroke as readily as a best friend (replay, 9 December 2026).
 */
export const TOUCH_FROM: Record<RelationshipLevel, string> = {
  nemesis: 'You do not trust this person at all. You do not want them touching you at all.',
  enemy: 'You are wary of this person. Their touch is not welcome.',
  acquaintance: 'You do not know this person well yet. Being touched by them is too close: it makes you shy, and you want a little more room.',
  friend: 'You like this person. A gentle touch from them flusters you: you do not mind it, and you are not sure what it means. Being hit or knocked about by them hurts.',
  best_friend: 'You love this person. A gentle touch from them is welcome, and you can be playful with it. Being hit by them hurts.',
};

/**
 * What a touch asks of her words: nothing in particular. Told to "say one short thing to them about
 * what they just did", with the level's sentence before it, she answered every touch the same way,
 * "Oh… you did X… it made me feel Y", and called a hit "a gentle touch" when the sentence spoke of
 * gentle touches (Nico, 10 Dec 2026). Now she hears only what was done, and answers as she likes,
 * or not at all. Offered "a few words, a sound, an emoji" she sent a bare emoji every time, a smile
 * to a nemesis's stroke included. Without "call them you" she narrated ("They hit me, hard, twice…").
 */
export const SPEAK_OF_TOUCH = 'They said nothing. Answer them in your own words, or not at all. You are talking to them: call them "you".';

/**
 * What her body just did about it, as her stance read chose: told to her words, so they agree with
 * her body. Without it, and without the level's sentence, a nemesis pushed a stroke away and said
 * it felt nice, and a friend hit back and then greeted them as if nothing had happened.
 */
export const BODY_DID: Record<Stance, string> = {
  away: 'You got out of their reach.',
  still: 'You stayed where you were.',
  closer: 'You leaned into their touch.',
  push: 'You pushed the pointer away from you.',
  hit: 'You hit the pointer back.',
};

/** The thought for a turn of her own about being touched (`prompt/thought.ts` carries it). Who they are to her is in her own prompt. */
export function touchBody(felt: Felt, stance?: Stance | null): string {
  const did = stance ? ` ${BODY_DID[stance]}` : '';
  return `${feltLine(felt)}${did} ${SPEAK_OF_TOUCH}`;
}

/** How she holds herself toward their hand, for a while. Her body carries it (`main/follow.ts`). */
export type Stance = 'away' | 'still' | 'closer' | 'push' | 'hit';
export const STANCES: readonly Stance[] = ['away', 'still', 'closer', 'push', 'hit'];

/**
 * The stance read. She is told how she feels and who they are to her, as her own prompt tells
 * her, and nothing about what either should lead to.
 */
/**
 * What she is asked. She is told the pointer is their hand and that she really moves it, so that
 * touching back is a choice she knows she has (Nico, 10 Dec 2026). On gemma4:e2b it holds 40 of
 * 40 cells (`npm run replay -- --stance-only`); describing "closer" as nuzzling, or putting push
 * and hit first, made a shy acquaintance and even a nemesis come closer to a pat.
 */
export const STANCE_ASK =
  'Read what they just did to you. The pointer on the screen is them, and you really move it. What does your body do? ' +
  'Reply "away" to get out of their reach, "still" to stay where you are, "closer" to lean into their touch, ' +
  '"push" to push the pointer away from you, or "hit" to hit the pointer back. One word.';

export function stanceInstructions(feeling: string, relationship: RelationshipLevel, ask: string = STANCE_ASK): string {
  return (
    `You are Navi, a small glowing fairy with wings who lives on a person's screen. You are feeling ${feeling}. ` +
    `Of nemesis, enemy, acquaintance, friend, best friend, this person is your ${relationship.replace('_', ' ')}. ${TOUCH_FROM[relationship]} ` +
    ask
  );
}

/** One stance named as a whole word, or null: two named is a model thinking out loud. */
export function parseStance(raw: string | null): Stance | null {
  if (raw === null) return null;
  const named = STANCES.filter((s) => new RegExp(`\\b${s}\\b`, 'i').test(raw));
  return named.length === 1 ? named[0]! : null;
}
