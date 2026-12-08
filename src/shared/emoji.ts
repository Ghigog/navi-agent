/**
 * Floating emoji notifications (emotions.md §9.2, originally NAV-64).
 *
 * Navi has no face. Her emotional state reaches the user through her body's colour and through
 * these, and the colour alone is a slow signal — a shift from happiness to boredom is a few
 * degrees of hue that nobody notices while reading. The emoji is the moment she visibly *feels*
 * something, which is most of what makes the emotion engine legible rather than internal.
 *
 * One appears when her emotion changes, when its intensity steps up, and when a message was kind
 * or mean (§6). An emoji on every turn is wallpaper; one on a change is a reaction. `trackEmoji`
 * is the one place that decides, for every surface that draws her.
 *
 * Pure, so the pools can be checked against the specification and the change rule tested without
 * a canvas.
 */

import type { Emotion, Sentiment } from './emotion.js';

/** Straight from emotions.md §9.2. If these drift from that table, the table is right. */
export const EMOJI_POOLS: Record<Emotion, readonly string[]> = {
  happiness: ['😊', '🌟', '💛', '🎉'],
  curiosity: ['🤔', '👀', '🔍', '💡'],
  boredom: ['😑', '💤', '🌀', '😶'],
  fear: ['😨', '😰', '🫨', '💙'],
  sadness: ['😢', '💙', '🌧️', '😔'],
  anger: ['😠', '🔥', '⚡', '😤'],
  pain: ['😣', '💔', '😖', '🫤'],
  oblivion: ['😶‍🌫️', '🕳️', '⬛', '😑'],
};

/** How a kind or mean message is answered (§9.2), before she replies. */
export type Reaction = Exclude<Sentiment, 'neutral'>;

export const REACTION_POOLS: Record<Reaction, readonly string[]> = {
  kind: ['💖', '🥰', '✨'],
  mean: ['🥺', '😞'],
};

/** Grow, hold, shrink. The hold is emotions.md's one second; the rest is what reads as a pop. */
export const EMOJI_GROW_MS = 220;
export const EMOJI_HOLD_MS = 1000;
export const EMOJI_SHRINK_MS = 320;
export const EMOJI_TOTAL_MS = EMOJI_GROW_MS + EMOJI_HOLD_MS + EMOJI_SHRINK_MS;

/** How far above her body it floats, in CSS pixels. */
export const EMOJI_RISE = 24;

/**
 * The emoji to show for a transition, or null when there is nothing to show.
 *
 * `previous` is null on the very first reading of a session. That deliberately *does* spawn one:
 * she has just woken up and felt something, and the user watching her load should see it.
 */
export function emojiFor(
  previous: Emotion | null,
  next: Emotion,
  random: () => number = Math.random,
): string | null {
  if (previous === next) return null;
  return pick(EMOJI_POOLS[next], random);
}

function pick(pool: readonly string[], random: () => number): string | null {
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? null;
}

/** The emoji for a kind or mean message. */
export function reactionEmoji(reaction: Reaction, random: () => number = Math.random): string | null {
  return pick(REACTION_POOLS[reaction], random);
}

/** What a surface remembers between events to decide whether an emoji is due. */
export interface EmojiTrack {
  /** Null until the first reading, which is where she already is and not a reaction. */
  emotion: Emotion | null;
  /** 0 to 3 (`intensityOf`), or null when core did not say. */
  intensity: number | null;
  /** A kind or mean emoji has been shown this turn. */
  reacted: boolean;
}

export const EMOJI_TRACK_START: EmojiTrack = { emotion: null, intensity: null, reacted: false };

/** The events `trackEmoji` reads; anything else passes through unchanged. */
export type EmojiEvent =
  | { type: 'emotion'; emotion: string; intensity?: number; reaction?: Reaction }
  | { type: string };

/**
 * The one emoji an event calls for, or null (§9.2).
 *
 * At most one a turn. A kind or mean message is answered before she replies, and that emoji is
 * the turn's: if the same turn then changes her emotion or steps its intensity up, nothing more
 * is shown, and the change is still seen in her colour and the chat header. `start` and `done`
 * mark the turn, so a change outside one (liked / not liked) shows as before.
 */
export function trackEmoji(
  track: EmojiTrack,
  event: EmojiEvent,
  random: () => number = Math.random,
): { track: EmojiTrack; char: string | null } {
  if (event.type === 'start' || event.type === 'done') {
    return { track: track.reacted ? { ...track, reacted: false } : track, char: null };
  }
  // She has come close, wanting them: her body says how she feels before she says anything.
  if (event.type === 'near') return { track, char: track.emotion === null ? null : pick(EMOJI_POOLS[track.emotion], random) };
  if (event.type !== 'emotion' || !('emotion' in event)) return { track, char: null };

  const emotion = event.emotion as Emotion;
  const intensity = typeof event.intensity === 'number' ? event.intensity : null;
  const next: EmojiTrack = { emotion, intensity, reacted: track.reacted };

  if (event.reaction === 'kind' || event.reaction === 'mean') {
    return { track: { ...next, reacted: true }, char: reactionEmoji(event.reaction, random) };
  }
  if (track.emotion === null || track.reacted) return { track: next, char: null };
  if (track.emotion !== emotion) return { track: next, char: emojiFor(track.emotion, emotion, random) };
  const steppedUp = intensity !== null && track.intensity !== null && intensity > track.intensity;
  return { track: next, char: steppedUp ? pick(EMOJI_POOLS[emotion], random) : null };
}

/** The brief glow (kind) or dim (mean) of her body (§9.1): up fast, held, then eased back. */
export const GLOW_RISE_MS = 200;
export const GLOW_HOLD_MS = 500;
export const GLOW_FALL_MS = 900;
export const GLOW_TOTAL_MS = GLOW_RISE_MS + GLOW_HOLD_MS + GLOW_FALL_MS;

/**
 * How far into the glow or dim she is, `age` milliseconds after it began: +1 at the height of a
 * glow, -1 at the depth of a dim, and 0 before, after and for no reaction. Zero means her
 * brightness is exactly what her Love Meter gives.
 */
export function glowAt(reaction: Reaction, age: number): number {
  if (age < 0 || age >= GLOW_TOTAL_MS) return 0;
  const sign = reaction === 'kind' ? 1 : -1;
  if (age < GLOW_RISE_MS) return sign * (age / GLOW_RISE_MS);
  if (age < GLOW_RISE_MS + GLOW_HOLD_MS) return sign;
  const left = 1 - (age - GLOW_RISE_MS - GLOW_HOLD_MS) / GLOW_FALL_MS;
  return sign * left * left;
}
