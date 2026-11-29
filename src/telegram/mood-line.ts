/**
 * Her mood in one compact line for a chat reply (emotions.md §9): `😊 Happiness · Friend`.
 * Pure. The emoji comes from the §9.2 pools in shared/emoji.ts.
 */

import { emojiFor } from '../shared/emoji.js';
import type { Emotion, RelationshipLevel } from '../shared/emotion.js';

/** emotions.md §5. */
export const LEVEL_NAMES: Record<RelationshipLevel, string> = {
  nemesis: 'Nemesis',
  enemy: 'Enemy',
  acquaintance: 'Acquaintance',
  friend: 'Friend',
  best_friend: 'Best Friend',
};

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface Mood { emotion: string; relationship: string }

export const sameMood = (a: Mood | null, b: Mood): boolean =>
  a !== null && a.emotion === b.emotion && a.relationship === b.relationship;

export function moodLine(mood: Mood, random: () => number = Math.random): string {
  const emoji = emojiFor(null, mood.emotion as Emotion, random) ?? '';
  const level = LEVEL_NAMES[mood.relationship as RelationshipLevel] ?? cap(mood.relationship);
  return `${emoji} ${cap(mood.emotion)} · ${level}`.trim();
}
