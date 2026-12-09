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
}

const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** "They have knocked into you 6 times in the last few minutes and never slowed down." */
export function feltLine(felt: Felt): string {
  const { hit, bump, stroke, pat } = felt.counts;
  const lines: string[] = [];
  if (hit > 0) lines.push(hit === 1 ? 'They hit you, hard.' : `They hit you, hard, ${times(hit)}.`);
  if (bump === 1) lines.push('They knocked into you as they went past and did not slow down.');
  if (bump > 1) {
    const span = felt.overMs >= 60_000 ? ' in the last few minutes' : '';
    lines.push(`They have knocked into you ${bump} times${span} and never slowed down.`);
  }
  if (felt.stroking === true) lines.push('They are stroking you, gently.');
  else if (stroke > 0) {
    const seconds = Math.round(felt.strokedMs / 1000);
    lines.push(seconds >= 2 ? `They stroked you, gently, for ${seconds} seconds.` : 'They stroked you, gently.');
  }
  if (pat > 0) lines.push(pat === 1 ? 'They stopped and touched you, gently.' : `They stopped and touched you, gently, ${times(pat)}.`);
  return lines.join(' ');
}

export const SPEAK_OF_TOUCH = 'They said nothing. Say one short thing to them about it, in your own voice.';

/** The thought for a turn of her own about being touched (`prompt/thought.ts` carries it). */
export function touchBody(felt: Felt): string {
  return `${feltLine(felt)} ${SPEAK_OF_TOUCH}`;
}

/** How she holds herself toward their hand, for a while. Her body carries it (`main/follow.ts`). */
export type Stance = 'away' | 'still' | 'closer';
export const STANCES: readonly Stance[] = ['away', 'still', 'closer'];

/**
 * The stance read. She is told how she feels and who they are to her, as her own prompt tells
 * her, and nothing about what either should lead to.
 */
export function stanceInstructions(feeling: string, relationship: RelationshipLevel): string {
  return (
    `You are Navi, a small fairy who lives on a person's screen. You are feeling ${feeling}. ` +
    `Of nemesis, enemy, acquaintance, friend, best friend, this person is your ${relationship.replace('_', ' ')}. ` +
    'Read what their hand just did to you. What does your body do? Reply "away" to get out of their reach, ' +
    '"still" to stay where you are, or "closer" to lean into their hand. One word.'
  );
}

/** One stance named as a whole word, or null: two named is a model thinking out loud. */
export function parseStance(raw: string | null): Stance | null {
  if (raw === null) return null;
  const named = STANCES.filter((s) => new RegExp(`\\b${s}\\b`, 'i').test(raw));
  return named.length === 1 ? named[0]! : null;
}
