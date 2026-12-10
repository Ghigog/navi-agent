/**
 * The sound read: whether being touched gets a sound out of her, and which (Nico, 10 Dec 2026).
 *
 * Like the stance read, it is hers: she is told how she feels, who they are to her and what they
 * just did, and the sounds her voice can make. Nothing maps a touch to a sound; a hit may get a
 * yelp, a giggle or nothing, as she takes it. The desktop only plays what she picks, always in
 * Babble's synth (`shared/babble.ts`), whatever voice she speaks in.
 */

import { SOUNDS, type Noise, type Sound } from '../shared/babble.js';
import type { RelationshipLevel } from '../shared/emotion.js';
import { TOUCH_FROM } from './touch.js';

/** The answer that is no sound. */
export const QUIET = 'quiet';

export function soundInstructions(feeling: string, relationship: RelationshipLevel): string {
  return (
    `You are Navi, a small glowing fairy with wings who lives on a person's screen. You are feeling ${feeling}. ` +
    `Of nemesis, enemy, acquaintance, friend, best friend, this person is your ${relationship.replace('_', ' ')}. ${TOUCH_FROM[relationship]} ` +
    'Read what they just did to you. Your voice can make wordless sounds, the way an animal does: ' +
    `${SOUNDS.join(', ')}. Do you make one? Reply with the sound, then "soft" or "loud", then "short" or "long". ` +
    `Or reply "${QUIET}" to make no sound. Nothing else.`
  );
}

/**
 * Her answer as a sound, or null for none: "quiet", nothing readable, or two sounds named (a model
 * thinking out loud). Soft and short unless she said otherwise.
 */
export function parseSound(raw: string | null): Noise | null {
  if (raw === null) return null;
  const named = SOUNDS.filter((s) => new RegExp(`\\b${s}s?\\b`, 'i').test(raw));
  if (named.length !== 1) return null;
  const sound: Sound = named[0]!;
  return { sound, loud: /\bloud\b/i.test(raw) && !/\bsoft\b/i.test(raw), long: /\blong\b/i.test(raw) && !/\bshort\b/i.test(raw) };
}
