/**
 * Touching back (emotions.md §14): she reaches for their pointer and moves it. A nuzzle when she
 * has chosen to come closer, a push when she has chosen to push their hand back, a hit when she
 * has chosen to hit it back.
 *
 * Which of them, if any, is hers: the stance read. This only says how often a body holding that
 * stance reaches out, and how far it moves the pointer. How far a hit carries it answers how hard
 * she was hit, a little more from someone she dislikes and a little less from someone she likes
 * (Nico, 10 Dec 2026), and never across the screen. The helper refuses any of it while a button
 * is down, so a drag is never pulled out of their hand.
 *
 * Pure: the clock goes in. Every number is a first guess.
 */

/** How she reaches for the pointer. */
export type ReachKind = 'nuzzle' | 'push' | 'hit';

/** Which reach a stance makes, if any. */
export function reachFor(stance: string | null): ReachKind | null {
  return stance === 'closer' ? 'nuzzle' : stance === 'push' ? 'push' : stance === 'hit' ? 'hit' : null;
}

/** Never two reaches closer together than this, by kind: a hit can come again sooner, as blows do. */
export const REACH_GAP_MS: Record<ReachKind, number> = { nuzzle: 2500, push: 2000, hit: 1200 };
/** At most this many in any minute. */
export const REACHES_A_MINUTE = 6;

/** Holding such a stance, she goes for the pointer when it comes nearer than this, px. */
export const MEET_PX = 60;

/** How far a nuzzle and a push move the pointer, px. */
export const NUZZLE_PX = 14;
export const PUSH_PX = 20;
/** A hit moves it this far for a blow of force 0, and this much more per unit of force. */
export const HIT_BASE_PX = 30;
export const HIT_PER_FORCE_PX = 45;
/** The furthest any hit moves the pointer. */
export const HIT_MAX_PX = 120;

/**
 * How far she moves the pointer. `force` is how hard the hardest recent touch was (1 is a hard
 * blow); `love` is the Love Meter, 0 to 1: a quarter more at the bottom, a fifth less at the top.
 */
export function reachPx(kind: ReachKind, force: number, love: number): number {
  if (kind === 'nuzzle') return NUZZLE_PX;
  if (kind === 'push') return PUSH_PX;
  const f = Number.isFinite(force) ? Math.max(0, Math.min(2, force)) : 1;
  const l = Number.isFinite(love) ? Math.max(0, Math.min(1, love)) : 0.5;
  return Math.round(Math.min(HIT_MAX_PX, (HIT_BASE_PX + HIT_PER_FORCE_PX * f) * (1.25 - 0.45 * l)));
}

/** When she last reached out, newest last, for the last minute. */
export type ReachState = readonly number[];
export const NO_REACHES: ReachState = [];

/** Whether she may reach out now; if so, the state that remembers it. */
export function mayReach(state: ReachState, kind: ReachKind, now: number): { state: ReachState; ok: boolean } {
  const recent = state.filter((t) => now - t < 60_000);
  const last = recent.at(-1);
  if (recent.length >= REACHES_A_MINUTE || (last !== undefined && now - last < REACH_GAP_MS[kind])) return { state: recent, ok: false };
  return { state: [...recent, now], ok: true };
}

/** The helper moves the pointer at most this far in one go (`nudge_cursor`), points. */
export const NUDGE_MAX = 12;

/** A move of the pointer, in pieces the helper will take. */
export function inPieces(dx: number, dy: number): { dx: number; dy: number }[] {
  const d = Math.hypot(dx, dy);
  if (!(d > 0) || !Number.isFinite(d)) return [];
  const n = Math.ceil(d / NUDGE_MAX);
  return Array.from({ length: n }, () => ({ dx: dx / n, dy: dy / n }));
}
