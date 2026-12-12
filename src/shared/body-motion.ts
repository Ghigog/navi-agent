/**
 * How each body state moves (NAV-158): pure functions of time, shared by both fairies.
 *
 * A state never sets what is drawn. It sets a *target* for a handful of channels, and the drawn
 * values chase the target by exponential smoothing, so wing rate, tint and opacity are continuous
 * across any change of state, in any order, even one that arrives mid-way through another. The
 * wing's phase is integrated by the renderer from the rate, so it is continuous too.
 *
 * Reduced motion: the targets for every channel that moves (wing rate, fold, breath, lean,
 * wobble) are held at idle's, so only tint and opacity change.
 */

import type { Point } from './geometry.js';
import { DAZE_MS, type BodyState } from './body.js';

export interface BodyParams {
  /** 0..1, how visible she is. Multiplies her existing opacity. */
  opacity: number;
  /** 0..1, how far her colour is drained towards a cool grey. */
  dim: number;
  /** Multiplier on her wingbeat rate. */
  wingRate: number;
  /** 0 = wings folded, 1 = fully open. */
  wingOpen: number;
  /** Multiplier on her breathing rate. */
  breathRate: number;
  /** Lean toward what she is looking at: a vector of length at most 1. */
  lookX: number;
  lookY: number;
}

export const IDLE_PARAMS: BodyParams = { opacity: 1, dim: 0, wingRate: 1, wingOpen: 1, breathRate: 1, lookX: 0, lookY: 0 };

/** Where each state wants the channels (the look vector is added by `targetFor`). */
const TARGETS: Record<BodyState, Omit<BodyParams, 'lookX' | 'lookY'>> = {
  idle: { opacity: 1, dim: 0, wingRate: 1, wingOpen: 1, breathRate: 1 },
  asleep: { opacity: 0.4, dim: 0.75, wingRate: 0.15, wingOpen: 0, breathRate: 0.45 },
  // Half unfurled and a little dim: a long cold start simply stays like this.
  waking: { opacity: 0.7, dim: 0.35, wingRate: 0.5, wingOpen: 0.6, breathRate: 0.8 },
  thinking: { opacity: 1, dim: 0, wingRate: 1.7, wingOpen: 1, breathRate: 1.2 },
  looking: { opacity: 1, dim: 0, wingRate: 1, wingOpen: 1, breathRate: 1 },
  dazed: { opacity: 0.85, dim: 0.2, wingRate: 1.3, wingOpen: 0.85, breathRate: 1 },
};

/**
 * Her wings once she has dozed off: folded behind her and barely beating, as when she is asleep
 * (Nico, 12 Dec 2026). Dozing draws a few frames a second (`renderer/loop.ts`'s rest rate), so
 * a resting wing is also what keeps that rate from showing as a stutter.
 */
export const RESTING_WINGS = { wingRate: TARGETS.asleep.wingRate, wingOpen: TARGETS.asleep.wingOpen } as const;

/** The time constant, in ms, with which she moves into a state. Sleep and waking are slow. */
const SETTLE_MS: Record<BodyState, number> = {
  idle: 700, asleep: 1400, waking: 2600, thinking: 350, looking: 450, dazed: 200,
};

/** How far a look leans her body, in design units. */
export const LOOK_LEAN = 5;

/**
 * The channels a state is heading for. `look` is the unit direction towards what she is looking
 * at, from `lookDirection`; it is used only in `looking`.
 */
export function targetFor(state: BodyState, look: Point | null, reducedMotion: boolean): BodyParams {
  const t = TARGETS[state];
  if (reducedMotion) {
    const idle = TARGETS.idle;
    return { ...idle, opacity: t.opacity, dim: t.dim, lookX: 0, lookY: 0 };
  }
  const dir = state === 'looking' && look !== null ? look : { x: 0, y: 0 };
  return { ...t, lookX: dir.x, lookY: dir.y };
}

/** One smoothing step towards the target. Frame-rate independent; never overshoots. */
export function stepBody(from: BodyParams, to: BodyParams, dtMs: number, state: BodyState): BodyParams {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / SETTLE_MS[state]);
  const mix = (a: number, b: number): number => a + (b - a) * k;
  return {
    opacity: mix(from.opacity, to.opacity),
    dim: mix(from.dim, to.dim),
    wingRate: mix(from.wingRate, to.wingRate),
    wingOpen: mix(from.wingOpen, to.wingOpen),
    breathRate: mix(from.breathRate, to.breathRate),
    lookX: mix(from.lookX, to.lookX),
    lookY: mix(from.lookY, to.lookY),
  };
}

/** The speed, in screen px/s, at which her wings reach about two thirds of their fastest. */
export const FLUTTER_SPEED = 500;

/**
 * How hard her wings work for how fast she is moving: 0 hovering in place, approaching 1 as she
 * flies faster. It saturates, so a dash across the screen is a blur rather than a runaway rate.
 */
export function flutterFor(pxPerSec: number): number {
  if (!(pxPerSec > 0)) return 0;
  return 1 - Math.exp(-pxPerSec / FLUTTER_SPEED);
}

/**
 * The daze wobble at `age` ms since it began, as a sideways offset in design units and a tilt in
 * radians. Zero at both ends, so she steps into and out of it without a jump.
 */
export function wobble(age: number): { dx: number; tilt: number } {
  if (age <= 0 || age >= DAZE_MS) return { dx: 0, tilt: 0 };
  const envelope = Math.sin((Math.PI * age) / DAZE_MS);
  const swing = Math.sin(age * 0.018);
  return { dx: swing * envelope * 4, tilt: swing * envelope * 0.18 };
}

/**
 * The unit vector from her towards what she looks at: the cursor, or the screen's centre when
 * there is no cursor sample. Null when it is where she already is.
 */
export function lookDirection(from: Point, cursor: Point | null, screenCentre: Point): Point | null {
  const at = cursor ?? screenCentre;
  const dx = at.x - from.x;
  const dy = at.y - from.y;
  const d = Math.hypot(dx, dy);
  return d < 1 ? null : { x: dx / d, y: dy / d };
}

/** How long a touch shows in her body, ms. */
export const JOLT_MS = 520;
/** The furthest a blow shoves her inside her own window, in design units, at full force. */
export const JOLT_REACH = 9;

/**
 * Being touched (`shared/touch.ts`): she is shoved the way the cursor was going and swings back
 * through where she was, like something light on a spring. Returns how far along that direction
 * she is, in design units, `age` ms after contact. `force` is 1 for a hard blow; a pat is a
 * fraction of that and anything past 1.5 is no harder to look at.
 */
export function joltAt(age: number, force: number): number {
  if (age < 0 || age >= JOLT_MS) return 0;
  const size = JOLT_REACH * Math.min(1.5, Math.max(0.15, force));
  return size * Math.exp(-age / 130) * Math.cos(age / 55);
}

/** How much she flattens against a blow, 0..1, `age` ms after contact: sharp, then gone. */
export function squashAt(age: number, force: number): number {
  if (age < 0 || age >= JOLT_MS) return 0;
  return Math.min(0.3, 0.22 * Math.min(1.5, Math.max(0.15, force))) * Math.exp(-age / 90);
}

/** How far she rocks from side to side while she is being stroked, in design units, `age` ms in. */
export function rockAt(age: number): number {
  return 1.6 * Math.sin(age / 190) * Math.min(1, age / 300);
}
