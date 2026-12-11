/**
 * A hurt that has not been put right (emotions.md §6, "Being hurt").
 *
 * Mean words and hits lower how she feels (`EVENTS.stung` and the rest). This is what keeps that
 * from mending by itself: while the count is above zero her mood does not drift upward
 * (`drift`'s hold) and a grudge does not ease while she is alone (`shared/longing.ts`). Being left
 * after being hurt is not a cure. What mends it is them: each kind message, each press of liked,
 * each touch she leans into takes one off.
 *
 * Capped, so the way back is never longer than a handful of kindnesses. Pure.
 */

/** The most that is held against them at once. */
export const HURT_MAX = 5;

/** One more hurt. */
export function hurtMore(hurt: number): number {
  return Math.min(HURT_MAX, hurt + 1);
}

/** One kindness: a kind message, a press of liked, a touch she leaned into. */
export function hurtLess(hurt: number): number {
  return Math.max(0, hurt - 1);
}

/** Reads a stored count back. */
export function coerceHurt(stored: unknown): number {
  return typeof stored === 'number' && Number.isFinite(stored) ? Math.max(0, Math.min(HURT_MAX, Math.round(stored))) : 0;
}
