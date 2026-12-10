/**
 * How Navi moves: the maths of following the cursor and of flying to a coordinate.
 *
 * Pure and free of Electron imports, like the rest of `shared/`, so every decision about where
 * she should be is testable without a display. The window call that acts on it is
 * `main/follow.ts`.
 *
 * Ported from the Godot build's `FollowController.gd`, now deleted (NAV-105), with one deliberate
 * change — see `ease`.
 */

import type { Point, Size } from './geometry.js';

/**
 * Where she sits relative to the cursor: down-right of it, as in the Godot build.
 *
 * This is the window's top-left, not her body. Her body is the middle of a 100px window, so at
 * this offset she floats clear of the cursor rather than under it, which is what keeps her out
 * of the way of the thing you are pointing at.
 */
export const FOLLOW_OFFSET: Point = { x: 70, y: 70 };

/** Godot's `lerp_speed`. Higher is snappier; 6 is the value the app has always had. */
export const LERP_SPEED = 6;

/** Under half a pixel is under the rounding, so it is arrival. */
export const SETTLE_PX = 0.5;

/** The window's top-left for a given cursor position. */
export function followTarget(cursor: Point, offset: Point = FOLLOW_OFFSET): Point {
  return { x: cursor.x + offset.x, y: cursor.y + offset.y };
}

/** The window's top-left that puts its centre — her body — on `point`. */
export function centreOn(point: Point, size: Size): Point {
  return { x: point.x - size.width / 2, y: point.y - size.height / 2 };
}

/**
 * Where her body belongs relative to the cursor, on a leash rather than a fixed offset (NAV-182):
 * drawn toward it while she is more than `radius` away, holding her ground once she is within
 * that, rather than re-centring on it. `radius` comes from the Love Meter (`emotion.ts`'s
 * `settleRadius`) — close for a friend, distant for a stranger.
 *
 * The direction she holds is whichever way she was approaching from, not a fixed compass point:
 * called every tick with her *current* body, the result pulls her along the straight line to the
 * cursor, so a cursor that stops moving leaves her settling smoothly onto it rather than snapping
 * sideways onto some canonical angle.
 */
export function leashTarget(body: Point, cursor: Point, radius: number): Point {
  const dx = body.x - cursor.x;
  const dy = body.y - cursor.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= radius) return body;
  const scale = radius / dist;
  return { x: cursor.x + dx * scale, y: cursor.y + dy * scale };
}

/**
 * Where her body belongs when she is keeping away from the cursor (emotions.md §14): exactly
 * `distance` from it, on the line she is already on. Unlike the leash, this also moves her when
 * the cursor comes closer than that: she backs off, and can be chased.
 */
export function standOff(body: Point, cursor: Point, distance: number): Point {
  const dx = body.x - cursor.x;
  const dy = body.y - cursor.y;
  const dist = Math.hypot(dx, dy);
  // Right on top of her there is no line to back along: she goes the way she usually sits.
  if (dist < 0.5) return { x: cursor.x + distance * Math.SQRT1_2, y: cursor.y + distance * Math.SQRT1_2 };
  const scale = distance / dist;
  return { x: cursor.x + dx * scale, y: cursor.y + dy * scale };
}

/**
 * One step of easing towards a target.
 *
 * Godot used `pos.lerp(target, lerp_speed * delta)`, which is frame-rate dependent: the same
 * `lerp_speed` gives different motion at 30fps and 60fps, and a dropped frame changes the
 * shape of the movement. `1 - exp(-speed * dt)` is the frame-rate independent form of the same
 * curve — at 60fps the two agree to within half a percent, and unlike the original it does not
 * overshoot when a slow frame pushes `speed * delta` past 1.
 *
 * Keep it eased. Snapping her to the cursor is a different and worse product: she is a fairy
 * following you, not a second cursor.
 */
export function ease(from: Point, to: Point, dtMs: number, speed = LERP_SPEED): Point {
  const t = 1 - Math.exp(-speed * (Math.max(0, dtMs) / 1000));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

/**
 * Her own pace while following or keeping away (Nico, 10 Dec 2026): she was on a leash, eased
 * towards the pointer at a speed that grew with the distance, so a shaken mouse whipped her round
 * after it like a dog on a lead. Now she flies under her own steam: she notices where the pointer
 * has gone a moment late (`notice`), and goes there no faster than she can fly, gathering and
 * losing speed as a body does (`stride`). All three scale with her pace (`paceFor`, the Love
 * Meter): a sad Navi notices late and drifts after you, a happy one is quick to see and darts.
 *
 * Flights to point at something keep `ease`: she is showing you a place, and should get there.
 */
/** Her top speed at her usual pace, px/s. */
export const CRUISE_PX_S = 650;
/** How quickly she gathers or sheds speed at her usual pace, px/s². */
export const ACCEL_PX_S2 = 2400;
/**
 * Near where she is going she slows: this many px/s for each px still to go, at her usual pace.
 * Times her top speed it must stay under `ACCEL_PX_S2`, or she cannot brake in time and overshoots.
 */
export const ARRIVE_GAIN = 3.5;
/** How long it takes her to take in where the pointer went, at her usual pace, seconds. */
export const NOTICE_S = 0.3;

/** Where she is and how she is moving. */
export interface Gait {
  pos: Point;
  vel: Point;
}

const pacing = (pace: number): number => (Number.isFinite(pace) && pace > 0 ? pace : 1);
/** A dropped frame must not become one long leap. */
const stepSeconds = (dtMs: number): number => Math.min(Math.max(0, dtMs), 100) / 1000;

/**
 * Where she believes the pointer is: following it, a moment behind. Quick jiggles cancel out
 * before she has taken them in, so shaking the mouse does not shake her.
 */
export function notice(seen: Point, cursor: Point, dtMs: number, pace = 1): Point {
  if (Math.hypot(cursor.x - seen.x, cursor.y - seen.y) < 0.25) return { ...cursor };
  const t = 1 - Math.exp((-pacing(pace) * stepSeconds(dtMs)) / NOTICE_S);
  return { x: seen.x + (cursor.x - seen.x) * t, y: seen.y + (cursor.y - seen.y) * t };
}

/** One step of her flying towards `target` under her own steam, never faster than her pace allows. */
export function stride(g: Gait, target: Point, dtMs: number, pace = 1): Gait {
  const p = pacing(pace);
  const dt = stepSeconds(dtMs);
  const dx = target.x - g.pos.x;
  const dy = target.y - g.pos.y;
  const dist = Math.hypot(dx, dy);
  const want = Math.min(CRUISE_PX_S * p, dist * ARRIVE_GAIN * p);
  const desired = dist > 0 ? { x: (dx / dist) * want, y: (dy / dist) * want } : { x: 0, y: 0 };
  let ax = desired.x - g.vel.x;
  let ay = desired.y - g.vel.y;
  const change = Math.hypot(ax, ay);
  const most = ACCEL_PX_S2 * p * dt;
  if (change > most) {
    ax *= most / change;
    ay *= most / change;
  }
  const vel = { x: g.vel.x + ax, y: g.vel.y + ay };
  return { pos: { x: g.pos.x + vel.x * dt, y: g.pos.y + vel.y * dt }, vel };
}

/** Whether she has arrived, within a rounding error. */
export function settled(a: Point, b: Point, epsilon = SETTLE_PX): boolean {
  return Math.abs(a.x - b.x) < epsilon && Math.abs(a.y - b.y) < epsilon;
}
