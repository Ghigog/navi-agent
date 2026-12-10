/**
 * Touch: what the mouse does to her, felt from the cursor samples the app already takes.
 *
 * She is click-through, so nothing here is a click. A touch is the cursor arriving on her body.
 * This file turns the stream of samples into what happened to her, and decides nothing about how
 * she takes it: a bump is a bump at every level of the Love Meter. What she makes of it is hers.
 *
 * Careless bumps count. She floats close to the hand that loves her, so working without minding
 * her knocks into her, like walking through a house without looking out for the dog. The kinds
 * are told apart because the difference is the message:
 *
 *  - a **bump** crosses her without slowing: they did not notice she was there
 *  - a **pat** slows or stops on her: they noticed her, even in passing
 *  - a **stroke** goes back and forth over her
 *  - a **hit** comes in fast and stops on her or turns back: they meant it
 *
 * Contact she causes herself, by drifting onto a cursor that is not moving, is not a touch, and
 * neither is being knocked into one (`KNOCKED_FOR_MS`).
 *
 * Pure: no Electron, no clock of its own. Every number is a first guess (9 December 2026).
 */

import { crossesBody, onBody } from './contact.js';
import type { Point } from './geometry.js';

export type TouchKind = 'bump' | 'pat' | 'stroke' | 'hit';

export interface Touch {
  kind: TouchKind;
  /** How hard it landed: the cursor's speed on arrival against what counts as hard for this hand. 1 and over is hard. */
  force: number;
  /** The cursor's speed on arrival, px/s. */
  speed: number;
  /** Which way the cursor was travelling when it arrived. A unit vector. */
  direction: Point;
  startedAt: number;
  durationMs: number;
  /** How many times the cursor turned back on itself while on her. */
  reversals: number;
}

export type TouchSignal =
  /** The moment of contact, before anyone knows what kind of touch it will be: her body's reflex. */
  | { type: 'impact'; direction: Point; speed: number; force: number }
  /** A stroke is under way, or has just ended. */
  | { type: 'stroking'; on: boolean }
  /** The contact is over and has a name. */
  | { type: 'touch'; touch: Touch };

export interface TouchSample {
  cursor: Point;
  /** The centre of her body on screen. */
  body: Point;
  t: number;
}

interface Contact {
  startedAt: number;
  speed: number;
  force: number;
  direction: Point;
  reversals: number;
  /** The slowest the cursor went while on her. */
  slowest: number;
  lastDirection: Point;
  /** When the cursor was last on or right beside her. */
  lastOn: number;
  stroking: boolean;
  /** At some point on her the hand moved as fast as a blow, however it arrived. */
  rough: boolean;
  /** Where her body was when the hand arrived. */
  where: Point;
}

/**
 * For this long after the hand arrives, "on her" means on the place she was touched, not on
 * wherever the touch has sent her. A touch knocks her the way the hand was going, so a fast pass
 * that stops a little further on used to find her flying into the resting pointer, and that read
 * as the hand stopping on her: a hit, from someone who only moved the mouse past her. About as
 * long as a knock carries her.
 */
export const KNOCKED_FOR_MS = 400;
/**
 * Her core is solid now (`shared/contact.ts`): a blow throws her ahead of the hand, which can no
 * longer stop on top of her. For `KNOCKED_FOR_MS` a hand that stops within this much of where she
 * was hit has stopped on her, px: about a frame's travel of a fast flick, past her edge.
 */
export const KNOCKED_REACH = 40;

/**
 * A hand already on her is rough from this share of a blow's speed: half, so 750 px/s for an
 * ordinary hand. Rubbing back and forth never reaches a blow's speed across so small a body, and
 * at that pace it is still no stroke.
 */
export const ROUGH_FORCE = 0.5;

/** Whether the hand on her is being violent: it arrived as a blow, or has moved roughly since. */
const violent = (c: Contact): boolean => c.rough || c.force >= 1;

export interface TouchState {
  previous: { cursor: Point; t: number } | null;
  /** A running average of how fast this hand moves the cursor, px/s: a trackpad and a fast mouse feel the same to her. */
  usual: number;
  contact: Contact | null;
}

/** A hand nobody has watched yet. */
export const USUAL_SPEED_START = 800;
export const INITIAL_TOUCH: TouchState = { previous: null, usual: USUAL_SPEED_START, contact: null };

/**
 * Her body, as far as touch goes, is her core and her wings (`shared/contact.ts`), and this much
 * past them: her core is solid, so a pointer pressing on it rests at its edge and must still be on her.
 */
export const TOUCH_PAD = 2;
/** Just past her body still counts as on her once contact has begun, so a stroke need not stay on a wing. */
export const TOUCH_HALO = 12;
/** The cursor has left her once it has been off her this long. */
export const LEAVE_MS = 150;
/** Under this a sample is the hand resting, not moving. */
export const MIN_MOVE_PX = 1.5;
/** Speed is never measured over less than this, ms: about one frame of a 60 Hz mouse. */
export const MIN_SPEED_DT_MS = 16;
/** Samples further apart than this are a sleep or a stall, not a movement. */
export const MAX_GAP_MS = 500;
/** Hard is this many times the hand's usual speed, and never less than the floor. */
export const HARD_FACTOR = 2.5;
export const HARD_FLOOR = 1500;
/** A turn only counts when the cursor is actually moving. */
export const REVERSAL_MIN_SPEED = 40;
/** Two turns over this long is a stroke. */
export const STROKE_REVERSALS = 2;
export const STROKE_MIN_MS = 350;
/** Staying on her this long is noticing her, however the cursor moved. */
export const LINGER_MS = 250;
/** Slowed to this share of the arrival speed, or under the floor, is stopping on her. */
export const SLOWED_TO = 0.35;
export const SLOW_FLOOR = 60;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Does the straight line from `a` to `b` pass within `radius` of `centre`? A point test misses a fast cursor, which can step right over her between two samples. */
export function crosses(a: Point, b: Point, centre: Point, radius: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const along = len2 === 0 ? 0 : clamp(((centre.x - a.x) * dx + (centre.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(a.x + dx * along - centre.x, a.y + dy * along - centre.y) <= radius;
}

/** How hard an arrival at `speed` is for a hand that usually moves at `usual`. */
export function forceOf(speed: number, usual: number): number {
  return speed / Math.max(HARD_FLOOR, usual * HARD_FACTOR);
}

function classify(c: Contact): Touch {
  const durationMs = c.lastOn - c.startedAt;
  const base = { force: c.force, speed: c.speed, direction: c.direction, startedAt: c.startedAt, durationMs, reversals: c.reversals };
  // Rubbing her hard or shaking her is not petting: it is a beating, and it reads as one.
  if (c.reversals >= 1 && violent(c)) return { kind: 'hit', ...base, force: Math.max(1, c.force) };
  if (c.reversals >= STROKE_REVERSALS && durationMs >= STROKE_MIN_MS) return { kind: 'stroke', ...base };
  const stayed = c.slowest <= Math.max(SLOW_FLOOR, c.speed * SLOWED_TO) || c.reversals >= 1 || durationMs >= LINGER_MS;
  if (!stayed) return { kind: 'bump', ...base };
  return { kind: c.force >= 1 ? 'hit' : 'pat', ...base };
}

/** One cursor sample in, what she felt out. */
export function stepTouch(state: TouchState, sample: TouchSample): { state: TouchState; signals: TouchSignal[] } {
  const { cursor, body, t } = sample;
  const previous = { cursor, t };
  const prev = state.previous;
  if (prev === null || t <= prev.t) return { state: { ...state, previous }, signals: [] };
  const dt = t - prev.t;
  if (dt > MAX_GAP_MS) {
    // Whatever was going on, the thread is lost. A stroke that was showing is put away.
    return { state: { ...state, previous, contact: null }, signals: state.contact?.stroking ? [{ type: 'stroking', on: false }] : [] };
  }

  const dx = cursor.x - prev.cursor.x;
  const dy = cursor.y - prev.cursor.y;
  const moved = Math.hypot(dx, dy);
  const moving = moved >= MIN_MOVE_PX;
  // Speed over at least a frame. The pointer moves in steps, one per mouse event, and two samples
  // a millisecond apart (a timer catching up after a stall) can hold a whole step: 8px in 1ms read
  // as 8000 px/s, a blow from a hand that was barely moving (Dylan, 10 Dec 2026).
  const speed = (moved * 1000) / Math.max(dt, MIN_SPEED_DT_MS);
  const direction = moving ? { x: dx / moved, y: dy / moved } : null;
  const signals: TouchSignal[] = [];
  let { contact, usual } = state;

  if (contact === null) {
    // The cursor has to come to her: it starts off her body and its path reaches it.
    const wasOff = !onBody(prev.cursor, body, TOUCH_PAD);
    // A hand creeping onto her moves too little per sample to have a direction of its own, and
    // still arrives: it is on her now and was not before. It came from where it was.
    const onNow = onBody(cursor, body, TOUCH_PAD);
    if (wasOff && (onNow || (direction !== null && crossesBody(prev.cursor, cursor, body, TOUCH_PAD)))) {
      const fx = body.x - prev.cursor.x;
      const fy = body.y - prev.cursor.y;
      const far = Math.hypot(fx, fy) || 1;
      const from = direction ?? { x: fx / far, y: fy / far };
      const force = forceOf(speed, usual);
      contact = { startedAt: t, speed, force, direction: from, reversals: 0, slowest: speed, lastDirection: from, lastOn: t, stroking: false, rough: force >= 1, where: { ...body } };
      signals.push({ type: 'impact', direction: from, speed, force });
    }
  } else {
    const knocked = t - contact.startedAt <= KNOCKED_FOR_MS;
    const near = (her: Point): boolean => onBody(cursor, her, TOUCH_HALO) || (moving && crossesBody(prev.cursor, cursor, her, TOUCH_HALO));
    // Just after a touch she may be flying into a pointer that has stopped, which is not the hand
    // staying on her. A hand still moving against her, pushing her along, is.
    const where = contact.where;
    const onWhere = onBody(cursor, where, KNOCKED_REACH) || (moving && crossesBody(prev.cursor, cursor, where, KNOCKED_REACH));
    const on = knocked ? onWhere || (moving && near(body)) : near(body);
    if (on) {
      let { reversals, lastDirection } = contact;
      if (direction !== null && speed >= REVERSAL_MIN_SPEED) {
        if (direction.x * lastDirection.x + direction.y * lastDirection.y < -0.3) reversals += 1;
        lastDirection = direction;
      }
      contact = { ...contact, reversals, lastDirection, slowest: Math.min(contact.slowest, moving ? speed : 0), lastOn: t, rough: contact.rough || forceOf(speed, usual) >= ROUGH_FORCE };
      const harsh = violent(contact);
      if (!contact.stroking && !harsh && contact.reversals >= STROKE_REVERSALS && t - contact.startedAt >= STROKE_MIN_MS) {
        contact = { ...contact, stroking: true };
        signals.push({ type: 'stroking', on: true });
      } else if (contact.stroking && harsh) {
        // What began as a stroke has turned rough: she stops taking it as one.
        contact = { ...contact, stroking: false };
        signals.push({ type: 'stroking', on: false });
      }
    } else if (t - contact.lastOn > LEAVE_MS) {
      if (contact.stroking) signals.push({ type: 'stroking', on: false });
      signals.push({ type: 'touch', touch: classify(contact) });
      contact = null;
    }
  }

  // Learned slowly, and only from movement: a resting hand says nothing about how fast it moves.
  if (moving) usual = clamp(usual + (speed - usual) * 0.02, 200, 3000);
  return { state: { previous, usual, contact }, signals };
}

/** How much of the cursor's speed a touch passes on to her, and the most it can. */
export const KNOCK_SHARE = 0.35;
export const KNOCK_MAX = 1400;

/** How fast she is sent off by an arrival at `speed`, px/s. She is light: a pat moves her a little, a blow across the room. */
export function knockSpeed(speed: number): number {
  return Math.min(KNOCK_MAX, Math.max(0, speed) * KNOCK_SHARE);
}

/**
 * What driving the mouse together felt like (owner, 9 December 2026): while she steers the
 * pointer, their hand on the same mouse is a touch. Holding on while she moves is a pat, the
 * gentlest thing she knows; yanking it away from her is a hit, as hard as the yank was fast.
 * Their hand that never moved is nothing she can feel.
 */
export interface Steering {
  /** She reached the target without the mouse being taken back. */
  arrived: boolean;
  /** How long their hand was felt moving with hers, ms. */
  handMs: number;
  /** The jerk that took it back, if one did. */
  yank: { speed: number; direction: Point } | null;
}

export function touchFromSteering(s: Steering, now: number): Touch | null {
  if (s.yank !== null) {
    const force = Math.max(1, forceOf(s.yank.speed, USUAL_SPEED_START));
    return { kind: 'hit', force, speed: s.yank.speed, direction: s.yank.direction, startedAt: now, durationMs: 0, reversals: 0 };
  }
  if (s.handMs < LINGER_MS) return null;
  return { kind: 'pat', force: 0.05, speed: 0, direction: { x: 0, y: 0 }, startedAt: now - s.handMs, durationMs: s.handMs, reversals: 0 };
}

/**
 * Touches that belong together. Her body feels each one; anything slower than a body (a log today,
 * her own model later) is told about the run of them, never each bump.
 */
export interface TouchEpisode {
  startedAt: number;
  /** When the last touch in it ended. */
  endedAt: number;
  counts: Record<TouchKind, number>;
  /** The greatest force in it. */
  hardest: number;
  /** How long she was stroked, in all. */
  strokedMs: number;
}

/** A run ends after this long with no touch. */
export const EPISODE_GAP_MS = 1500;

export function addTouch(episode: TouchEpisode | null, touch: Touch): TouchEpisode {
  const endedAt = touch.startedAt + touch.durationMs;
  const base = episode ?? { startedAt: touch.startedAt, endedAt, counts: { bump: 0, pat: 0, stroke: 0, hit: 0 }, hardest: 0, strokedMs: 0 };
  return {
    startedAt: base.startedAt,
    endedAt: Math.max(base.endedAt, endedAt),
    counts: { ...base.counts, [touch.kind]: base.counts[touch.kind] + 1 },
    hardest: Math.max(base.hardest, touch.force),
    strokedMs: base.strokedMs + (touch.kind === 'stroke' ? touch.durationMs : 0),
  };
}

export function episodeOver(episode: TouchEpisode, now: number): boolean {
  return now - episode.endedAt > EPISODE_GAP_MS;
}

const NAMES: Record<TouchKind, [string, string]> = { hit: ['hit', 'hits'], bump: ['bump', 'bumps'], pat: ['pat', 'pats'], stroke: ['stroke', 'strokes'] };

/** One line for a person reading the log: "3 bumps, 1 pat · hardest 40% of a hard blow". */
export function describeEpisode(e: TouchEpisode): string {
  const parts = (['hit', 'bump', 'pat', 'stroke'] as const)
    .filter((k) => e.counts[k] > 0)
    .map((k) => `${e.counts[k]} ${NAMES[k][e.counts[k] === 1 ? 0 : 1]}`);
  const stroked = e.strokedMs > 0 ? ` · stroked for ${(e.strokedMs / 1000).toFixed(1)} s` : '';
  return `${parts.join(', ')} · hardest ${Math.round(e.hardest * 100)}% of a hard blow${stroked}`;
}
