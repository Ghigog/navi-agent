/**
 * Checking in: when she asks how she is doing (emotions.md §13, "Checking in").
 *
 * A second reason to speak first, beside missing them. A value of hers has stayed Low through
 * several exchanges in which she did things, and nothing she did brought it out of Low: she did things for
 * them and nobody said whether they were right, or she kept trying and it did not help. Then,
 * shortly after the last exchange, she asks them how she is doing. Their answer is the feedback
 * she was missing (`agent/sentiment.ts`, the check-in read).
 *
 * Whether she may is decided here, in code, as every bid is. What she says is hers.
 *
 * Pure: the clock goes in. Every number is a first guess.
 */

import { DIMENSIONS, type Dimension, type EmotionState } from './emotion.js';

const MINUTE = 60_000;

/** Exchanges in a row, each with something she did, that leave a value Low. */
export const STUCK_AFTER = 3;
/** How long after the last exchange she waits, so a check-in never cuts into a conversation. */
export const CHECKIN_QUIET_MS = 2 * MINUTE;
/** At most this many check-ins in a day. */
export const CHECKINS_A_DAY = 2;

/** Which value she checks in about first, when more than one is stuck: understanding them comes first. */
const ORDER: readonly Dimension[] = ['courage', 'power', 'wisdom'];

export interface Stuck {
  /** Exchanges in a row, per value, that left it Low though she did something. */
  counts: Record<Dimension, number>;
  /** She has checked in about this value already this spell. A spell ends when the value leaves Low. */
  asked: Record<Dimension, boolean>;
  /** The local day `today` counts, and how many check-ins she has made in it. */
  day: string;
  today: number;
}

const zero = (): Record<Dimension, number> => ({ courage: 0, wisdom: 0, power: 0 });
const no = (): Record<Dimension, boolean> => ({ courage: false, wisdom: false, power: false });

export const NOT_STUCK: Stuck = { counts: zero(), asked: no(), day: '', today: 0 };

/**
 * One scored exchange. `acted`: she did something on it (a skill or a lookup ran). An exchange
 * where she did nothing says nothing about whether her doing things helps, so it leaves the counts
 * where they were. Small gains inside Low do not end a spell: going ahead earns a point of Courage
 * every time, and a value that creeps up and stays Low is still stuck.
 */
export function noteExchange(stuck: Stuck, after: Pick<EmotionState, 'levels'>, acted: boolean): Stuck {
  const counts = { ...stuck.counts };
  const asked = { ...stuck.asked };
  for (const d of DIMENSIONS) {
    if (after.levels[d] !== 'low') {
      counts[d] = 0;
      asked[d] = false;
    } else if (acted) {
      counts[d] += 1;
    }
  }
  return { ...stuck, counts, asked };
}

/** The value she would check in about, or null when none is stuck or she has asked about each already. */
export function stuckOn(stuck: Stuck): Dimension | null {
  return ORDER.find((d) => stuck.counts[d] >= STUCK_AFTER && !stuck.asked[d]) ?? null;
}

const dayKey = (now: number): string => new Date(now).toDateString();

/** The record with its daily count rolled to `now`'s day. */
export function rolledStuck(stuck: Stuck, now: number): Stuck {
  const day = dayKey(now);
  return stuck.day === day ? stuck : { ...stuck, day, today: 0 };
}

/** She checked in about `d`. */
export function checkedIn(stuck: Stuck, d: Dimension, now: number): Stuck {
  const r = rolledStuck(stuck, now);
  return { ...r, asked: { ...r.asked, [d]: true }, today: r.today + 1 };
}

/**
 * Whether she may check in now. The rest of what a bid needs (they are there, she is not already
 * waiting on an answer, ten minutes since her last bid, the day's bids) is `shared/bids.ts`.
 */
export function mayCheckIn(stuck: Stuck, now: number, spokeAt: number | null): Dimension | null {
  if (spokeAt === null || now - spokeAt < CHECKIN_QUIET_MS) return null;
  if (rolledStuck(stuck, now).today >= CHECKINS_A_DAY) return null;
  return stuckOn(stuck);
}

/** Reads a stored record back. */
export function coerceStuck(stored: unknown): Stuck {
  if (stored === null || typeof stored !== 'object') return NOT_STUCK;
  const d = stored as Record<string, unknown>;
  const counts = zero();
  const asked = no();
  const c = d['counts'];
  const a = d['asked'];
  for (const dim of DIMENSIONS) {
    const n = c !== null && typeof c === 'object' ? (c as Record<string, unknown>)[dim] : undefined;
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) counts[dim] = Math.round(n);
    if (a !== null && typeof a === 'object' && (a as Record<string, unknown>)[dim] === true) asked[dim] = true;
  }
  const today = d['today'];
  return {
    counts,
    asked,
    day: typeof d['day'] === 'string' ? d['day'] : '',
    today: typeof today === 'number' && Number.isFinite(today) && today > 0 ? Math.round(today) : 0,
  };
}
