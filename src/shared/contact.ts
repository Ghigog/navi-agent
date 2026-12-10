/**
 * Her body as something the pointer can meet (Nico, 10 Dec 2026): what of her can be touched,
 * and what happens when the pointer presses into her.
 *
 * What can be touched is what is drawn: her core and her four wings (`renderer/fairy.ts`), not a
 * circle round them. It used to be a 23 px circle, which missed her wing tips and counted the air
 * between her wings as her.
 *
 * Her core is solid. The pointer never sinks into it: it pushes her out of its way, and how fast
 * it was going is what she gets. A brisk hit throws her off and she bounces; a gentle press moves
 * her as far as the hand pushes and no further, like pressing against something real. The pointer
 * is theirs, so she always gives way: nothing here ever holds the pointer back. Her wings are
 * felt but not solid: the pointer brushes through them and gives her a little knock.
 *
 * Pure: no Electron, no clock. Every number is a first guess.
 */

import type { Point } from './geometry.js';

/** Her core, solid: the pointer stops this far from her middle, px. Her pearl is drawn about 7 px; this is its glow. */
export const CORE_PX = 9;

/**
 * One wing as a capsule: a line from `from` to `to` px out from her middle along the wing, set
 * `across` px off that line toward its trailing edge, and `radius` px thick either side. Drawn at
 * 0.8x from the redesign's units: the upper pair is 21.6 px long and 6.8 px wide each side, the
 * lower 14.4 by 4.8. Each is a little thicker than drawn, because they beat.
 */
interface Wing { angle: number; from: number; to: number; across: number; radius: number }
export const WINGS: readonly Wing[] = [
  { angle: 40, from: 4.5, to: 19.5, across: 1, radius: 7.5 },
  { angle: 118, from: 3, to: 13, across: 0.7, radius: 5.5 },
];

const DEG = Math.PI / 180;

/** A wing's line on screen, for a body at `centre`. `side` is -1 for her left, 1 for her right. */
function wingLine(w: Wing, side: number, centre: Point): [Point, Point] {
  // Her wings point up from her core and are turned out by `angle`, mirrored for the left pair,
  // exactly as the renderer turns them.
  const a = side * w.angle * DEG;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const at = (along: number): Point => {
    const x = side * w.across;
    const y = -along;
    return { x: centre.x + x * cos - y * sin, y: centre.y + x * sin + y * cos };
  };
  return [at(w.from), at(w.to)];
}

/** Every wing's line and thickness, for a body at `centre`. */
export function wings(centre: Point): { line: [Point, Point]; radius: number }[] {
  const out: { line: [Point, Point]; radius: number }[] = [];
  for (const w of WINGS) for (const side of [-1, 1]) out.push({ line: wingLine(w, side, centre), radius: w.radius });
  return out;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** How far `p` is from the segment `a`–`b`. */
export function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
}

/** How close two segments come to each other. */
export function betweenSegments(a: Point, b: Point, c: Point, d: Point): number {
  // They cross: no distance at all.
  const cross = (p: Point, q: Point, r: Point): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(toSegment(a, c, d), toSegment(b, c, d), toSegment(c, a, b), toSegment(d, a, b));
}

/** Is `p` on her core or a wing, or within `pad` px of one? */
export function onBody(p: Point, centre: Point, pad = 0): boolean {
  if (Math.hypot(p.x - centre.x, p.y - centre.y) <= CORE_PX + pad) return true;
  return wings(centre).some((w) => toSegment(p, w.line[0], w.line[1]) <= w.radius + pad);
}

/**
 * Does the pointer's path from `a` to `b` touch her core or a wing, or come within `pad` px?
 * A point test misses a fast pointer, which can step right over her between two samples.
 */
export function crossesBody(a: Point, b: Point, centre: Point, pad = 0): boolean {
  if (toSegment(centre, a, b) <= CORE_PX + pad) return true;
  return wings(centre).some((w) => betweenSegments(a, b, w.line[0], w.line[1]) <= w.radius + pad);
}

/** Does the pointer's path reach her wings without reaching her core? */
export function brushesWing(a: Point, b: Point, centre: Point): boolean {
  return toSegment(centre, a, b) > CORE_PX && crossesBody(a, b, centre);
}

/**
 * How much she bounces off a pointer that meets her core this fast, 0 to `BOUNCE_MAX`. A soft
 * press does not bounce at all; a blow bounces most.
 */
export const BOUNCE_MAX = 0.6;
/** Under this the pointer is pressing, not hitting, px/s: she moves with it and stops when it stops. */
export const PRESS_PX_S = 120;
/** From this she bounces as much as she ever does, px/s. */
export const BLOW_PX_S = 1400;
/** The fastest any press or blow sends her, px/s. */
export const THROWN_MAX = 1600;
/** The pointer's path is followed in steps no longer than this, px, so a fast one still pushes her along rather than through. */
const STEP_PX = 2;

/** How a pointer meeting her core at `speed` px/s takes her: 0 for a press she only gives way to, up to 1 for a blow. */
function briskness(speed: number): number {
  return clamp((speed - PRESS_PX_S) / (BLOW_PX_S - PRESS_PX_S), 0, 1);
}

export interface Pressed {
  /** Where her middle is now: never closer to the pointer than `CORE_PX`. */
  body: Point;
  /** How she is now moving of her own momentum, px/s: what the blow gave her. */
  vel: Point;
  /** The pointer met her core on this step. */
  hit: boolean;
}

/**
 * The pointer moved from `from` to `to` in `dtMs`, and her middle is at `body` moving at `vel`
 * (what is left of the last blow). She is pushed out of its way along its whole path, so a fast
 * pointer carries her ahead of it, or slips off to one side when it caught her off-centre, as a
 * ball would. Then she takes the pointer's speed along the line between them: all of it and a
 * bounce for a blow (`give` scales the bounce: how she holds herself), none for a press, which only
 * moves her as far as the hand went.
 */
export function press(body: Point, vel: Point, from: Point, to: Point, dtMs: number, give = 1): Pressed {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const moved = Math.hypot(dx, dy);
  if (toSegment(body, from, to) >= CORE_PX) return { body, vel, hit: false };

  const dir = moved > 0 ? { x: dx / moved, y: dy / moved } : null;
  const steps = Math.max(1, Math.ceil(moved / STEP_PX));
  let at = { ...body };
  for (let i = 1; i <= steps; i++) {
    const p = { x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps };
    const ox = at.x - p.x;
    const oy = at.y - p.y;
    const d = Math.hypot(ox, oy);
    if (d >= CORE_PX) continue;
    // Dead centre has no "out": she goes the way the pointer was going, or up if it was still.
    const n = d > 0.01 ? { x: ox / d, y: oy / d } : dir ?? { x: 0, y: -1 };
    at = { x: p.x + n.x * CORE_PX, y: p.y + n.y * CORE_PX };
  }

  const ox = at.x - body.x;
  const oy = at.y - body.y;
  const shifted = Math.hypot(ox, oy);
  if (shifted === 0) return { body, vel, hit: false };
  const n = { x: ox / shifted, y: oy / shifted };
  // The pointer's speed into her, and hers away from it already.
  const seconds = Math.max(dtMs, 16) / 1000;
  const into = dir === null ? 0 : ((dx * n.x + dy * n.y) / seconds);
  // Anything of hers still heading into the pointer is stopped against it.
  const heading = vel.x * n.x + vel.y * n.y;
  const kept = heading < 0 ? { x: vel.x - n.x * heading, y: vel.y - n.y * heading } : vel;
  const already = Math.max(0, heading);
  if (into <= already) return { body: at, vel: kept, hit: true };
  const brisk = briskness(into);
  const g = Number.isFinite(give) ? clamp(give, 0, 1) : 1;
  // A press leaves her where the hand put her; a blow sends her on at its speed, and more for the bounce.
  const wanted = Math.min(THROWN_MAX, into * brisk * (1 + BOUNCE_MAX * brisk) * g);
  const extra = Math.max(0, wanted - already);
  return { body: at, vel: { x: kept.x + n.x * extra, y: kept.y + n.y * extra }, hit: true };
}

/** A wing brushed in passing gives her this share of the pointer's speed. */
export const WING_SHARE = 0.15;
