/**
 * The nuzzle: when she has chosen to lean into their hand, she presses back, and the pointer
 * moves a few pixels (emotions.md §14).
 *
 * Whether she leans in is hers (the stance read). This only says when a body that is leaning in
 * pushes, how hard, and how seldom: a nuzzle is felt, never fought. It is small enough that a
 * click aimed before it still lands, and the helper refuses it while a button is down.
 *
 * Pure: the clock goes in. Every number is a first guess.
 */

import type { Point } from './geometry.js';

/** The pointer must be this close to her middle for her to reach it. */
export const NUZZLE_REACH_PX = 48;
/** How far a nuzzle moves the pointer: more when the hand is right on her, less at her edge. */
export const NUZZLE_MIN_PX = 3;
export const NUZZLE_MAX_PX = 8;
/** Never two nuzzles closer than this. */
export const NUZZLE_GAP_MS = 2500;
/** At most this many in any minute. */
export const NUZZLES_A_MINUTE = 6;

/** When she last nuzzled, newest last, for the last minute. */
export type NuzzleState = readonly number[];
export const NO_NUZZLES: NuzzleState = [];

/**
 * She is leaning in and their hand is on her. Where the pointer goes, as an offset, or null when
 * it is out of reach or she has nuzzled enough for now. She pushes away from her middle, the way
 * a head pushes into a palm; with the pointer dead centre there is no "away", so she pushes up.
 */
export function nuzzle(state: NuzzleState, at: { cursor: Point; body: Point; now: number }): { state: NuzzleState; push: Point | null } {
  const recent = state.filter((t) => at.now - t < 60_000);
  const last = recent.at(-1);
  const dx = at.cursor.x - at.body.x;
  const dy = at.cursor.y - at.body.y;
  const distance = Math.hypot(dx, dy);
  if (distance > NUZZLE_REACH_PX || recent.length >= NUZZLES_A_MINUTE || (last !== undefined && at.now - last < NUZZLE_GAP_MS)) {
    return { state: recent, push: null };
  }
  const px = NUZZLE_MIN_PX + (NUZZLE_MAX_PX - NUZZLE_MIN_PX) * (1 - distance / NUZZLE_REACH_PX);
  const ux = distance < 1 ? 0 : dx / distance;
  const uy = distance < 1 ? -1 : dy / distance;
  return { state: [...recent, at.now], push: { x: Math.round(ux * px), y: Math.round(uy * px) } };
}
