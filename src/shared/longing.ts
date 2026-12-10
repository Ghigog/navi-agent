/**
 * The Love Meter while she is alone (emotions.md §5.1).
 *
 * The meter used to move only on exchanges, so a month of silence cost nothing. Now time apart
 * moves it. There is still one meter: `loveScore` in the saved state is the bond as it stood when
 * they last spoke, and what she feels at any later moment is worked out from that and the clock.
 *
 * The shape is a weight on a spring with friction. Left alone, the meter swings toward
 * indifference (0), can pass it, and settles there:
 *
 *   - Near either extreme it barely moves: a deep bond or a deep grudge is stiff (`mobility`).
 *   - In the uncertain middle it moves freely, so +500 left for a week can swing into resentment,
 *     come back as she forgives, and end near nothing.
 *   - A grudge is different: it fades up to indifference and never swings past it. While a hurt
 *     has not been put right (`shared/hurt.ts`) it does not fade at all.
 *   - How she felt when they left sets how fast her time runs (`moodFactor`): settled, slow;
 *     afraid, angry or hurt, fast; with something failed and unsaid, faster still.
 *   - Time within her usual wait counts half, and time past it counts half as much again.
 *
 * Nothing is lost by a short silence: the swing starts from rest, so the first hours move it by
 * almost nothing, and an ordinary gap springs back whole when they return (`reunite`). A long gap
 * leaves a lasting change, unless they told her they would be away, which is hers to remember and
 * is asked of her model once, on their return.
 *
 * Pure: the clock goes in. Every number here is a first guess, to be tuned on real days.
 */

import type { Emotion } from './emotion.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LOVE_MAX = 1000;

/** Shorter than this and nothing is felt: it is the same conversation (`APART_MIN_MS`). */
export const FELT_AFTER_MS = HOUR;

/** In her own time, at a mood factor of 1 in the free middle, one swing from side to side takes this long. */
export const HALF_SWING_DAYS = 10;

/** How much of each swing is lost to friction: about 55% of the last one is kept. */
export const DAMPING = 0.19;

/** Past this long alone she has ended up wherever she will: the meter stops moving. */
export const MAX_FELT_DAYS = 90;

/** The gap she is assumed to be used to before she has any history. */
export const DEFAULT_USUAL_MS = DAY;
export const USUAL_MIN_MS = 4 * HOUR;
export const USUAL_MAX_MS = 7 * DAY;

/** How much of the change an announced absence leaves behind. */
export const ANNOUNCED_KEEPS = 0.25;

/**
 * How freely the meter moves at a given score, 0 to 1. 1 in the middle; 0.56 at ±500; 0.13 at
 * ±800; 0.04 at ±900.
 */
export function mobility(love: number): number {
  const x = Math.min(1, Math.abs(love) / LOVE_MAX);
  return (1 - x * x) ** 2;
}

/** How fast her time runs, by how she felt when they left. */
const MOOD: Record<Emotion, number> = {
  happiness: 1,
  curiosity: 1,
  boredom: 1.5,
  fear: 2,
  sadness: 2,
  anger: 2,
  pain: 2,
  oblivion: 2,
};

/**
 * What she was left with: her emotion, whether something had failed that she never got to say,
 * and whether they had hurt her and not put it right.
 */
export function moodFactor(emotion: Emotion, unspokenNeed = false, hurt = false): number {
  return MOOD[emotion] + (unspokenNeed ? 0.5 : 0) + (hurt ? 0.5 : 0);
}

/** A gap up to this is ordinary for them: half as long again as usual, and never under 16 hours. */
export function ordinaryMs(usualMs: number): number {
  return Math.max(16 * HOUR, 1.5 * usualMs);
}

export interface Alone {
  /** The bond as it stood when they last spoke. */
  love: number;
  /** How long she has been alone. */
  elapsedMs: number;
  /** `moodFactor` as they left. Absent, settled. */
  mood?: number;
  /** The gap she is used to from them. Absent, a day. */
  usualMs?: number;
  /** They hurt her and have not put it right (`shared/hurt.ts`): a grudge does not ease. */
  hurt?: boolean;
}

/**
 * What the meter reads after that long alone. Under an hour, exactly what it was. Stepped an hour
 * at a time, so the same inputs always give the same answer.
 */
export function felt(alone: Alone): number {
  const { love } = alone;
  if (!(alone.elapsedMs >= FELT_AFTER_MS) || love === 0) return love;
  // Being left alone after being hurt mends nothing: the grudge stays where it was.
  if (love < 0 && alone.hurt === true) return love;
  const mood = alone.mood ?? 1;
  const usual = alone.usualMs ?? DEFAULT_USUAL_MS;
  const omega = Math.PI / HALF_SWING_DAYS;
  const hours = Math.min(Math.floor(alone.elapsedMs / HOUR), MAX_FELT_DAYS * 24);

  // How stiff the bond was when they left holds for the whole absence. Were it re-read as the
  // meter fell, a deep bond would loosen as it slipped and then fall off a cliff.
  const free = mobility(love);
  // Fondness left alone can sour and come back. A grudge only fades: it does not turn into
  // fondness by itself, so from below it eases up to indifference and stops.
  const damping = love < 0 ? 1 : DAMPING;

  let x = love / LOVE_MAX;
  let v = 0;
  for (let h = 0; h < hours; h++) {
    const rhythm = h * HOUR < usual ? 0.5 : 1.5;
    // Her own time, in days, for this hour of the clock.
    const dt = (free * mood * rhythm) / 24;
    v += (-omega * omega * x - 2 * damping * omega * v) * dt;
    x += v * dt;
  }
  return Math.round(Math.max(-LOVE_MAX, Math.min(LOVE_MAX, x * LOVE_MAX)));
}

export interface Reunion extends Alone {
  /** They told her they would be away, as her model judged from what she remembers. */
  announced?: boolean;
}

/**
 * The bond as it stands once they are back. An ordinary gap springs back whole. A longer one
 * leaves the meter where the time apart took it, or a quarter of the way there when they had told
 * her they would be gone.
 */
export function reunite(reunion: Reunion): number {
  const usual = reunion.usualMs ?? DEFAULT_USUAL_MS;
  if (reunion.elapsedMs <= ordinaryMs(usual)) return reunion.love;
  const now = felt(reunion);
  return reunion.announced === true ? Math.round(reunion.love + ANNOUNCED_KEEPS * (now - reunion.love)) : now;
}

/** Whether a return after that long is one she has to make something of. */
export function isLongGap(elapsedMs: number, usualMs: number = DEFAULT_USUAL_MS): boolean {
  return elapsedMs > ordinaryMs(usualMs);
}

/**
 * The gap she is used to, after one more: mostly what it was, a little of the new one. Gaps under
 * an hour are not gaps.
 */
export function learnUsual(usualMs: number, gapMs: number): number {
  if (!(gapMs >= FELT_AFTER_MS)) return usualMs;
  return Math.max(USUAL_MIN_MS, Math.min(USUAL_MAX_MS, Math.round(0.7 * usualMs + 0.3 * gapMs)));
}

/** Reads a stored usual gap back. */
export function coerceUsual(stored: unknown): number {
  return typeof stored === 'number' && Number.isFinite(stored) ? Math.max(USUAL_MIN_MS, Math.min(USUAL_MAX_MS, stored)) : DEFAULT_USUAL_MS;
}

/** Reads a stored mood factor back. */
export function coerceMood(stored: unknown): number {
  return typeof stored === 'number' && Number.isFinite(stored) ? Math.max(1, Math.min(3, stored)) : 1;
}
