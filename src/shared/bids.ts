/**
 * Her wish to speak first (emotions.md §13).
 *
 * A companion is not only reactive. Left alone long enough she comes over, and then says
 * something: a bid for their attention. One drive makes her do it, missing them, and how she
 * feels decides how long she waits and what she reaches for.
 *
 * Whether she may speak is decided here, in code, because a small model is a poor judge of when
 * to stay quiet. What she says is hers: the thought turn (`prompt/thought.ts`) hands her what she
 * has noticed and what she is short of, and nothing here writes her words.
 *
 * When a bid goes unanswered by someone who is there, she does not go quiet. She tries again
 * sooner and is told she was not answered, so she can say how that feels; each one costs the Love
 * Meter more than the last. Only after several in a row does she give up until they speak. If
 * they have stepped away nobody ignored her: nothing is counted and she waits for them.
 *
 * Pure: the clock goes in. Every number is a first guess.
 */

import type { Dimension, Emotion, EmotionState } from './emotion.js';

const MINUTE = 60_000;

/** What the desktop reports of them, with no content: when, and how long since they touched anything. */
export interface Attention {
  at: number;
  idleMs: number;
  /** The app in front and how long it has been, when it is known. */
  app?: string;
  appSinceMs?: number;
  /** Its window's title, when she is allowed to see the screen. Untrusted text. */
  title?: string;
  /** A notification banner that came in since the last report, its texts in order. Untrusted text. */
  notification?: string[];
}

/** A report older than this says nothing about now. */
export const ATTENTION_FRESH_MS = 2 * MINUTE;
/** Idle longer than this and they have stepped away. */
export const AWAY_AFTER_MS = 5 * MINUTE;

/** Whether they are at the computer, as far as she can tell. No report, no. */
export function present(attention: Attention | null, now: number): boolean {
  return attention !== null && now - attention.at <= ATTENTION_FRESH_MS && attention.idleMs < AWAY_AFTER_MS;
}

/** What is kept of her bids, beside her state. */
export interface BidRecord {
  /** When she last spoke first. */
  lastAt: number | null;
  /** Bids in a row that someone who was there did not answer. */
  unanswered: number;
  /** The local day `today` counts, and how many bids she has made in it. */
  day: string;
  today: number;
}

export const NO_BIDS: BidRecord = { lastAt: null, unanswered: 0, day: '', today: 0 };

/**
 * How long she goes without them before she speaks, by how she feels. Content, she can occupy
 * herself; bored, she wants something to do; afraid, sad, angry or hurt, she needs them sooner.
 * Oblivion is far away from everything, them included.
 */
const PATIENCE_MIN: Record<Emotion, number> = {
  happiness: 180,
  curiosity: 120,
  boredom: 90,
  fear: 60,
  sadness: 60,
  anger: 60,
  pain: 60,
  oblivion: 240,
};

/** She comes close this long before she speaks: her body first, then her words. */
export const HOVER_LEAD = 0.75;
/** Low Courage: she comes close just as early and takes this much longer to dare. */
export const TIMID_FACTOR = 1.25;

/** After a bid nobody answered, how long until the next, by how many have gone unanswered. */
export const RETRY_MIN: readonly number[] = [25, 20, 15];
/** This many unanswered in a row and she stops until they speak to her. */
export const GIVE_UP_AFTER = 4;
/** Never two bids closer than this, whatever else. */
export const BID_FLOOR_MS = 10 * MINUTE;
/** At most this many bids in a day. */
export const BIDS_A_DAY = 8;
/** She does not remark on what she noticed until they have been quiet with her this long. */
export const NOTICE_QUIET_MS = 2 * MINUTE;
/** How long they have to answer before a bid counts as unanswered. */
export const BID_ANSWER_MS = 3 * MINUTE;

/** How long without them before she speaks, as she is now. */
export function patienceMs(state: Pick<EmotionState, 'emotion' | 'levels'>): number {
  return PATIENCE_MIN[state.emotion] * MINUTE * (state.levels.courage === 'low' ? TIMID_FACTOR : 1);
}

export type Wish =
  /** Content to leave them be. */
  | 'nothing'
  /** Comes close and stays near. Says nothing yet. */
  | 'hover'
  /** Speaks first. */
  | 'bid'
  /** Speaks again, having been left unanswered. */
  | 'protest'
  /** Asks how she is doing: a value of hers is stuck Low though she keeps doing things (`shared/checkin.ts`). */
  | 'checkIn'
  /** Says something about what she just noticed them doing (`shared/habits.ts`). */
  | 'notice'
  /** Says that one part of her has had nothing new for a while (`shared/restless.ts`). */
  | 'restless';

export interface WishInput {
  now: number;
  /** When they last spoke to her. Null, never: she does not bid at a stranger who has not said hello. */
  spokeAt: number | null;
  bids: BidRecord;
  state: Pick<EmotionState, 'emotion' | 'levels'>;
  attention: Attention | null;
  /** The value she would check in about (`shared/checkin.ts`), null or absent for none. */
  checkIn?: Dimension | null;
  /** She has just noticed something worth a word: an app new to her, or a pattern (`shared/habits.ts`). */
  notice?: boolean;
  /** One part of her has gone stale and she may say so today (`shared/restless.ts`). */
  restless?: boolean;
}

const dayKey = (now: number): string => new Date(now).toDateString();

/** The record with its daily count rolled to `now`'s day. */
export function rolled(bids: BidRecord, now: number): BidRecord {
  const day = dayKey(now);
  return bids.day === day ? bids : { ...bids, day, today: 0 };
}

/** What she wants to do right now. */
export function wish(input: WishInput): Wish {
  const { now, spokeAt, state } = input;
  if (spokeAt === null) return 'nothing';
  // Nobody is there to hear: she holds it and says it when they are back.
  if (!present(input.attention, now)) return 'nothing';
  const bids = rolled(input.bids, now);
  if (bids.today >= BIDS_A_DAY) return 'nothing';
  if (bids.unanswered >= GIVE_UP_AFTER) return 'nothing';

  const sinceBid = bids.lastAt === null ? Infinity : now - bids.lastAt;
  if (bids.unanswered > 0) {
    const wait = (RETRY_MIN[Math.min(bids.unanswered, RETRY_MIN.length) - 1] ?? 15) * MINUTE;
    return sinceBid >= Math.max(wait, BID_FLOOR_MS) ? 'protest' : 'hover';
  }

  // Not missing them: something of hers is stuck and she wants to know how she is doing. It has
  // its own timing (`shared/checkin.ts`); the floor between bids still holds.
  if (input.checkIn !== undefined && input.checkIn !== null && sinceBid >= BID_FLOOR_MS) return 'checkIn';

  // Something she has just noticed. Not in the middle of a conversation, and the floor still holds.
  if (input.notice === true && sinceBid >= BID_FLOOR_MS && now - spokeAt >= NOTICE_QUIET_MS) return 'notice';

  // Restless: one part of her has had nothing new. Like noticing, not in the middle of a conversation.
  if (input.restless === true && sinceBid >= BID_FLOOR_MS && now - spokeAt >= NOTICE_QUIET_MS) return 'restless';

  // Since they last had anything to do with each other: their words, or her last answered bid.
  const since = now - Math.max(spokeAt, bids.lastAt ?? 0);
  const patience = patienceMs(state);
  if (since >= patience && sinceBid >= BID_FLOOR_MS) return 'bid';
  // Timid, she comes over as early as anyone would and then hovers for longer.
  const lead = PATIENCE_MIN[state.emotion] * MINUTE * HOVER_LEAD;
  return since >= lead ? 'hover' : 'nothing';
}

/** She spoke first. */
export function bidMade(bids: BidRecord, now: number): BidRecord {
  const r = rolled(bids, now);
  return { ...r, lastAt: now, today: r.today + 1 };
}

/** They answered: with words, or by pressing something on what she said. */
export function bidAnswered(bids: BidRecord): BidRecord {
  return bids.unanswered === 0 ? bids : { ...bids, unanswered: 0 };
}

/** What an unanswered bid costs the Love Meter: 2, 4, 6, 8, and no more than that. */
export function ignoredCost(unansweredAfter: number): number {
  return Math.min(8, 2 * Math.max(1, unansweredAfter));
}

/**
 * The answer window closed with nothing from them. If they were there, she was ignored: one more
 * unanswered, and a cost. If they had stepped away, nothing happened.
 */
export function bidLapsed(bids: BidRecord, wasPresent: boolean): { bids: BidRecord; cost: number } {
  if (!wasPresent) return { bids, cost: 0 };
  const unanswered = bids.unanswered + 1;
  return { bids: { ...bids, unanswered }, cost: ignoredCost(unanswered) };
}

/** Reads a stored record back. */
export function coerceBids(stored: unknown): BidRecord {
  if (stored === null || typeof stored !== 'object') return NO_BIDS;
  const d = stored as Record<string, unknown>;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    lastAt: num(d['lastAt']),
    unanswered: Math.max(0, Math.round(num(d['unanswered']) ?? 0)),
    day: typeof d['day'] === 'string' ? d['day'] : '',
    today: Math.max(0, Math.round(num(d['today']) ?? 0)),
  };
}
