/**
 * The memory engine (memory.md): what she is told fades unless she uses it.
 *
 * Pure and synchronous, like `emotion.ts`. No I/O and no clock of its own: the time is passed in,
 * so a test decides how long she was left alone, and fading carries on while the app is closed
 * because it is worked out from the stamps when it is next asked.
 *
 * A `Trace` is how well one memory is held. It has a strength that halves every `halfLife`:
 *
 *   short-term  new. Starts at `START_STRENGTH` with `START_HALF_LIFE_MS`, and is forgotten once
 *               its strength is under `FORGET_BELOW` (a little over a day if never used).
 *   long-term   used at least once. Each use puts the strength back to `FULL_STRENGTH` and
 *               multiplies the half-life, so it fades more slowly every time.
 *   core        its uses have earned `CORE_AT` credit. It no longer fades.
 *
 * A use earns credit by how long it has been since the last one (`creditFor`): a use straight
 * after another earns `MIN_CREDIT`, one a full `FULL_GAP_MS` later earns 1. So three uses on three
 * days make a memory core, and three in one minute do not.
 */

const HOUR_MS = 60 * 60 * 1000;

/** Where a new memory starts. Half of full: being told is weaker than having used it. */
export const START_STRENGTH = 0.5;
/** Where any use puts it back to. */
export const FULL_STRENGTH = 1;
/** Under this it is forgotten. */
export const FORGET_BELOW = 0.05;
/** How fast a memory that has never been used fades. */
export const START_HALF_LIFE_MS = 8 * HOUR_MS;
/** A use this long after the last one counts in full. */
export const FULL_GAP_MS = 8 * HOUR_MS;
/** What a use straight after the last one counts for. */
export const MIN_CREDIT = 0.25;
/** A use multiplies the half-life by `1 + HALF_LIFE_GROWTH * credit`: three times at full credit. */
export const HALF_LIFE_GROWTH = 2;
/** Credit at which a memory becomes core. */
export const CORE_AT = 3;

export interface Trace {
  /** Strength as it was at `at`. Between 0 and `FULL_STRENGTH`. */
  strength: number;
  /** When `strength` was true: when it was saved, or last used. */
  at: number;
  /** How long it takes the strength to halve. */
  halfLife: number;
  /** How many times it has been used. */
  uses: number;
  /** What those uses earned, spacing counted. Core at `CORE_AT`. */
  credit: number;
  /** Core memories do not fade. */
  core: boolean;
}

export type Stage = 'short-term' | 'long-term' | 'core';

/** Something just saved. */
export function newTrace(now: number): Trace {
  return { strength: START_STRENGTH, at: now, halfLife: START_HALF_LIFE_MS, uses: 0, credit: 0, core: false };
}

/** Something that is core from the start: what the user put there by hand. */
export function coreTrace(now: number): Trace {
  return { strength: FULL_STRENGTH, at: now, halfLife: START_HALF_LIFE_MS, uses: 0, credit: CORE_AT, core: true };
}

/** How strong it is at `now`. A clock that went backwards fades nothing. */
export function strengthAt(trace: Trace, now: number): number {
  if (trace.core) return FULL_STRENGTH;
  const elapsed = Math.max(0, now - trace.at);
  return trace.strength * Math.pow(0.5, elapsed / trace.halfLife);
}

export function forgotten(trace: Trace, now: number): boolean {
  return strengthAt(trace, now) < FORGET_BELOW;
}

/** The moment it will be forgotten if never used again. Infinity for a core memory. */
export function forgottenAt(trace: Trace): number {
  if (trace.core) return Infinity;
  if (trace.strength < FORGET_BELOW) return trace.at;
  return trace.at + trace.halfLife * Math.log2(trace.strength / FORGET_BELOW);
}

/** What a use is worth, by how long it has been since the memory was saved or last used. */
export function creditFor(gapMs: number): number {
  const spaced = Math.min(1, Math.max(0, gapMs) / FULL_GAP_MS);
  return MIN_CREDIT + (1 - MIN_CREDIT) * spaced;
}

/**
 * She needed it and found it, or was told it again. Back to full strength, a longer half-life,
 * and core once the credit is there. A memory already forgotten is not brought back by this: the
 * caller removes those before anything can find them.
 */
export function use(trace: Trace, now: number): Trace {
  if (trace.core) return { ...trace, uses: trace.uses + 1, at: Math.max(trace.at, now) };
  const earned = creditFor(now - trace.at);
  const credit = trace.credit + earned;
  return {
    strength: FULL_STRENGTH,
    at: Math.max(trace.at, now),
    halfLife: trace.halfLife * (1 + HALF_LIFE_GROWTH * earned),
    uses: trace.uses + 1,
    credit,
    // A hair of slack, so twelve quarter-credits and three whole ones both arrive.
    core: credit >= CORE_AT - 1e-9,
  };
}

export function stageOf(trace: Trace): Stage {
  return trace.core ? 'core' : trace.uses > 0 ? 'long-term' : 'short-term';
}

/** Reads a stored trace back; null when it is not one, and the caller decides what that means. */
export function coerceTrace(stored: unknown): Trace | null {
  if (stored === null || typeof stored !== 'object') return null;
  const raw = stored as Partial<Record<keyof Trace, unknown>>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const strength = num(raw.strength);
  const at = num(raw.at);
  const halfLife = num(raw.halfLife);
  if (strength === null || at === null || halfLife === null || halfLife <= 0) return null;
  return {
    strength: Math.min(FULL_STRENGTH, Math.max(0, strength)),
    at,
    halfLife,
    uses: Math.max(0, Math.floor(num(raw.uses) ?? 0)),
    credit: Math.max(0, num(raw.credit) ?? 0),
    core: raw.core === true,
  };
}
