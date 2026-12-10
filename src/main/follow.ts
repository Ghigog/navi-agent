/**
 * Cursor following, and the flight primitive pointing is built on (NAV-102).
 *
 * The window position is the main process's to own, so this runs here rather than in the
 * renderer — the renderer cannot move its own window, and asking it to would put the decision
 * on the far side of an IPC hop from the cursor sample that drives it.
 *
 * It imports nothing from Electron, in the same way and for the same reason as
 * `conversation.ts`: the window arrives as a three-method port and the cursor as a source, so
 * a whole follow-pause-fly-restore cycle runs under test without a display.
 *
 * Ported from the Godot build's `FollowController.gd`, now deleted (NAV-105). That version also
 * carried `navigate_sequence` and the arrow drawing; the arrow arrived with NAV-103's `point_to`,
 * as `onFlight` below. A sequence of points is NAV-106's `main/guidance.ts`, built on `flyTo` and
 * `setPaused` rather than as a second motion path.
 */

import { whole, type Point } from '../shared/geometry.js';

export { whole };
import { lookDirection } from '../shared/body-motion.js';
import type { ReachKind } from '../shared/nuzzle.js';
export type { ReachKind };
import { brushesWing, CORE_PX, onBody, press, WING_SHARE } from '../shared/contact.js';
import { centreOn, ease, leashTarget, LERP_SPEED, notice, settled, standOff, stride } from '../shared/motion.js';
import type { CursorSource } from './cursor.js';

/** The window, reduced to what following needs. `BrowserWindow` satisfies it. */
export interface FollowWindow {
  getBounds(): { x: number; y: number; width: number; height: number };
  setPosition(x: number, y: number): void;
  isDestroyed(): boolean;
  /**
   * macOS clears a window's sticky-across-Spaces flag on some `setPosition`/`setBounds` calls
   * (a long-standing Electron/AppKit quirk), which is silent and has no event to catch it with.
   * Following calls `setPosition` on every tick that moves her, so without re-asserting this the
   * overlay can stop following the user across a Mission Control Space swipe while every other,
   * mostly-static window keeps doing so.
   */
  setVisibleOnAllWorkspaces?(visible: boolean, opts?: { visibleOnFullScreen?: boolean; skipTransformProcessType?: boolean }): void;
}

/**
 * Why she is standing still. A set rather than a boolean because the reasons overlap — the
 * chat window can be open while something else has also asked her to hold — and a boolean
 * would have whichever ended last decide for both.
 *
 * `'asleep'` is NAV-158's: while she is asleep she lies where she is, and following resumes on
 * `ready`. Like the others it ends independently of the rest.
 *
 * `'boxed'` is first run's: she waits in the envelope until it is opened, then sets off from it.
 *
 * `'guidance'` is NAV-106's, kept separate from `'chat'` because the two end independently: a
 * guided walk-through can run with the chat window open the whole time, and closing the chat
 * window must not resume following out from under a walk-through still in progress.
 */
export type PauseReason = 'chat' | 'guidance' | 'asleep' | 'boxed';

/** How long she holds a flight target before following again, when a caller does not say. */
export const DEFAULT_HOLD_MS = 1500;

/**
 * A flight that has not arrived in this long is not going to. Exponential easing converges in
 * about 1.3 seconds across a whole screen, so this is a stuck-state guard rather than a budget.
 */
export const MAX_FLIGHT_MS = 5000;

export interface FollowOptions {
  window: FollowWindow;
  cursor: CursorSource;
  /**
   * How close her body settles to the cursor once she has closed the distance (NAV-182), in CSS
   * pixels. The Love Meter owns the real number (`shared/emotion.ts`'s `settleRadius`) and
   * `setRadius` keeps it current as it changes; this is only where she starts out.
   */
  radius?: number;
  speed?: number;
  /**
   * How fast she moves, as a multiple of `speed`: her mood's (`shared/emotion.ts`'s `paceFor`),
   * kept current by `setPace`. Following, flying and backing off all go at it; a knock does not.
   */
  pace?: number;
  /**
   * Called while she is flying, with the target expressed relative to the centre of her window,
   * and once with `null` when the flight ends (NAV-103).
   *
   * This exists because of a real gap: the renderer draws in window coordinates and is never
   * told where its window is on screen, so it cannot work out which way "over there" is. Rather
   * than teaching the renderer about screen space, the main process — which already knows both
   * numbers, on the tick that moves her — does the subtraction and sends the answer.
   */
  onFlight?: (relative: Point | null) => void;
  /**
   * While a look tool runs (`setLooking`): the unit direction from her body to the cursor, or to
   * `screenCentre` when there is no cursor sample, on every tick; `null` once when it ends or
   * when there is nothing to turn towards (NAV-158).
   */
  onLook?: (direction: Point | null) => void;
  /**
   * How fast her window is moving, in px/s: on every tick that moves her, and once with 0 when
   * she stops. Her wings beat with it.
   */
  onSpeed?: (pxPerSec: number) => void;
  /** Her window moved: her body's centre on screen. Her speech bubbles follow her with it. */
  onMove?: (body: Point) => void;
  /** Where she looks when the cursor is unknown. Defaults to her own position, which is no turn. */
  screenCentre?: () => Point;
}

export interface Follow {
  setPaused(reason: PauseReason, paused: boolean): void;
  /** False while paused or flying. */
  isFollowing(): boolean;
  isFlying(): boolean;
  /** True while a look tool is running: `onLook` is called each tick. */
  setLooking(on: boolean): void;
  /** How close she settles to the cursor from now on (NAV-182). Takes effect on the next tick. */
  setRadius(px: number): void;
  /** How fast she moves from now on, as a multiple of her usual speed (`paceFor`). Next tick. */
  setPace(multiplier: number): void;
  /**
   * Suspends following, eases her body onto `point`, holds there, then follows again.
   *
   * Resolves once she has held and following is restored, so a caller can await the whole
   * gesture. It never rejects: a pointing gesture that goes wrong must cost the gesture, not
   * the turn that asked for it.
   */
  flyTo(point: Point, opts?: { hold?: number; quiet?: boolean }): Promise<void>;
  /**
   * She was touched (`shared/touch.ts`): she is carried the way the cursor was going, as fast as
   * `pxPerSec`, and slows to a stop. Where she comes to rest inside her leash she stays; past it
   * she drifts back. Nothing happens while she is flying somewhere or holding still.
   */
  knock(direction: Point, pxPerSec: number): void;
  /**
   * How she holds herself toward the cursor for now, which is hers to decide (emotions.md §14), or
   * null for her usual self. `away`: she stops following, stays where she is, and backs off only
   * when it comes nearer than `AWAY_PX`.
   * `still`: she stays where she is and a touch does not carry her. `closer`: she comes right up
   * to it and a touch barely moves her.
   */
  setStance(stance: FollowStance | null): void;
  /**
   * Something touched her and she has not yet made up her mind about it: she stops where she is,
   * for up to `ms` or until `setStance` says how she holds herself, whichever is first. A knock
   * still carries her. Without this she went on following the hand that had just touched her
   * for the second or two her model took, and only then backed away (Nico, 10 Dec 2026).
   */
  startle(ms: number): void;
  /**
   * She reaches for the pointer and moves it (emotions.md §14): flies at it, meets it with her
   * core and carries it `px` further the way she was going, with `shove` called for each bit of
   * that so the real pointer can be moved with her. `nuzzle` is slow and soft, `push` firmer,
   * `hit` a dart and a bounce back. False, and nothing happens, when the pointer is out of her
   * reach or she is flying somewhere or holding still.
   */
  reach(kind: ReachKind, px: number, shove: (dx: number, dy: number) => void): boolean;
  /** She is moving the pointer herself, or has only just: what the pointer does now is her doing, not a touch. */
  pushing(): boolean;
  /** Ends a flight early and restores following. */
  abort(): void;
  stop(): void;
}

interface Flight {
  /** Where the *window* is going: the target, offset so her body lands on it. */
  target: Point;
  /** Where she is pointing at, in screen coordinates. What the user actually cares about. */
  destination: Point;
  hold: number;
  /** Just going somewhere, not pointing at it: no arrow. */
  quiet: boolean;
  startedAt: number | null;
  arrivedAt: number | null;
  resolve: () => void;
}

export type FollowStance = 'away' | 'still' | 'closer' | 'push' | 'hit';

/**
 * How each reach goes: how far off the pointer can be for her to go for it, px; how fast she flies
 * at it and how fast she then carries it, px/s; and how fast she bounces off it after, px/s.
 */
export const REACH: Record<ReachKind, { reach: number; approach: number; carry: number; recoil: number }> = {
  nuzzle: { reach: 70, approach: 160, carry: 70, recoil: 0 },
  push: { reach: 100, approach: 260, carry: 160, recoil: 120 },
  hit: { reach: 180, approach: 1100, carry: 1000, recoil: 450 },
};
/**
 * Pushed or thrown by the pointer, she stays where it left her this long before she follows again:
 * a gentle press is how to move her out of the way of something on the screen (Nico, 10 Dec 2026).
 */
export const PUSHED_HOLD_MS = 4000;
/** A reach that has not met the pointer in this long is given up. */
export const REACH_GIVE_UP_MS = 1500;
/** After a reach, this long before the pointer is felt again: her own push must not come back as a touch. */
export const REACH_SETTLE_MS = 250;
/** Keeping away, she stays at least this far from the cursor, px. */
export const AWAY_PX = 240;
/** Leaning in, she settles this close to it, px: nearer than any Love Meter level puts her. */
export const CLOSER_PX = 30;
/** How much of a knock she takes, by how she holds herself. */
const KNOCK_TAKEN: Record<FollowStance, number> = { away: 1, still: 0, closer: 0.25, push: 0.6, hit: 0.6 };

/** How quickly a knock dies away, per second: at 6 she travels a sixth of her starting speed in px. */
export const KNOCK_DRAG = 6;
/** Under this a knock is over, px/s. */
const KNOCK_REST = 4;

/** Her starting distance, before anything has told `setRadius` what the Love Meter says. */
const DEFAULT_RADIUS = 100;

/** Where she rests while keeping away: where she is, unless the cursor is nearer than `distance`. */
export function keepAway(body: Point, cursor: Point, distance: number): Point {
  return Math.hypot(body.x - cursor.x, body.y - cursor.y) >= distance ? { ...body } : standOff(body, cursor, distance);
}

const finite = (p: Point): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);

export function createFollow(opts: FollowOptions): Follow {
  const { window: win, cursor } = opts;
  const speed = opts.speed ?? LERP_SPEED;
  let pace = opts.pace !== undefined && Number.isFinite(opts.pace) && opts.pace > 0 ? opts.pace : 1;

  const paused = new Set<PauseReason>();
  let flight: Flight | null = null;
  let looking = false;
  let radius = opts.radius ?? DEFAULT_RADIUS;
  let stance: FollowStance | null = null;
  /** What is left of the last knock, px/s. */
  let knocked: Point = { x: 0, y: 0 };
  /** Her own speed while following or keeping away, px/s (`stride`). */
  let vel: Point = { x: 0, y: 0 };
  /** Where she thinks the pointer is, a moment behind it (`notice`). Null until she next follows. */
  let seen: Point | null = null;
  /** Taken aback by a touch: for this long, or until she knows how she holds herself. */
  let startleMs = 0;
  let startledUntil: number | null = null;
  /** The pointer's last sample, for how it moved into her. Null when there is none to trust. */
  let lastCursor: Point | null = null;
  /** A wing was being brushed on the last tick: a brush knocks her once, not every tick it lasts. */
  let brushing = false;
  /** She is reaching for the pointer. */
  let reaching: {
    kind: ReachKind; left: number; dir: Point | null; startedAt: number | null;
    shove: (dx: number, dy: number) => void;
  } | null = null;
  /** Until when she stays where the pointer pushed her. */
  let pushedUntil = -Infinity;
  /** Until when what the pointer does is still her own push. */
  let settlingUntil = -Infinity;
  let clock = 0;

  // The sub-pixel position, kept separately from the window's own integer bounds. Rounding
  // every frame and easing from the rounded value is what made the Godot build jitter, and is
  // why `FollowController.gd` keeps a float position too.
  let pos: Point | null = null;
  // What we last asked the window for, so a tick that changes nothing costs no window call.
  let applied: Point | null = null;
  let last: number | null = null;
  let moving = false;
  const still = (): void => {
    if (!moving) return;
    moving = false;
    opts.onSpeed?.(0);
  };

  const land = (): void => {
    const done = flight;
    flight = null;
    if (done) {
      if (!done.quiet) opts.onFlight?.(null);
      done.resolve();
    }
  };

  const tick = (cursorPoint: Point, t: number): void => {
    if (win.isDestroyed()) return;
    // A cursor sample that is not a place is no sample: she waits for the next one.
    if (!finite(cursorPoint)) return;

    const bounds = win.getBounds();
    // If anything else moved the window — a first tick, a drag, a display change — ease from
    // where she actually is rather than from where we last thought we put her.
    if (pos === null || applied === null || bounds.x !== applied.x || bounds.y !== applied.y) {
      pos = { x: bounds.x, y: bounds.y };
      applied = { x: bounds.x, y: bounds.y };
      vel = { x: 0, y: 0 };
    }

    const dt = last === null ? 0 : t - last;
    last = t;
    clock = t;
    const pointerFrom = lastCursor;
    lastCursor = { ...cursorPoint };
    if (dt <= 0) return;
    if (reaching !== null && (flight !== null || paused.size > 0)) reaching = null;
    if (reaching !== null) return reachTick(cursorPoint, t, dt, bounds);

    // Her body, not the window's corner: a 100px window is mostly transparent aura, and both the
    // leash and the look direction are about where she visibly is.
    const body = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    if (looking) {
      opts.onLook?.(lookDirection(body, cursorPoint, opts.screenCentre?.() ?? body));
    }

    if (flight !== null && flight.startedAt === null) flight.startedAt = t;

    // A flight outranks a pause. Pointing at something is most useful exactly when the chat
    // window is open, which is the pause that would otherwise swallow it.
    // Keeping away she does not follow: she stays where she is, and only backs off when the
    // pointer comes nearer than she will have it (Dylan, 10 Dec 2026).
    // She goes where she believes the pointer is, a moment behind it, so a shaken mouse does not
    // shake her (Nico, 10 Dec 2026).
    const following = flight === null && paused.size === 0;
    seen = !following ? null : seen === null ? { ...cursorPoint } : notice(seen, cursorPoint, dt, pace);
    if (startleMs > 0) {
      startledUntil = t + startleMs;
      startleMs = 0;
    }
    if (startledUntil !== null && t >= startledUntil) startledUntil = null;
    const toward = seen ?? cursorPoint;
    const resting =
      startledUntil !== null || t < pushedUntil ? body
      // Keeping away she minds where the hand really is, not where she last took it to be: a
      // hand coming for her is the one thing she does not take her time over.
      : stance === 'away' ? keepAway(body, cursorPoint, Math.max(radius, AWAY_PX))
      : leashTarget(body, toward, stance === 'closer' ? Math.min(radius, CLOSER_PX) : radius);
    const target = flight !== null ? flight.target : paused.size === 0 ? centreOn(resting, bounds) : null;
    if (target === null || flight !== null) knocked = { x: 0, y: 0 };
    if (!following) vel = { x: 0, y: 0 };
    if (target === null) return still();

    const stuck = flight !== null && flight.startedAt !== null && t - flight.startedAt > MAX_FLIGHT_MS;
    let eased: Point;
    if (stuck) eased = target;
    else if (!following) eased = ease(pos, target, dt, speed * pace);
    else {
      // Startled, she stops where she is: her momentum is shed at once, not glided off.
      if (startledUntil !== null) vel = { x: 0, y: 0 };
      const gait = stride({ pos, vel }, target, dt, pace);
      vel = gait.vel;
      eased = gait.pos;
    }
    // A knock carries her on top of the leash: inside it nothing pulls her back, so she stays
    // where the blow left her, and past it the leash wins as the knock dies away.
    let carried = knocked.x !== 0 || knocked.y !== 0;
    let next = carried ? { x: eased.x + (knocked.x * dt) / 1000, y: eased.y + (knocked.y * dt) / 1000 } : eased;
    if (carried) {
      const keep = Math.exp((-KNOCK_DRAG * dt) / 1000);
      knocked = Math.hypot(knocked.x, knocked.y) * keep < KNOCK_REST ? { x: 0, y: 0 } : { x: knocked.x * keep, y: knocked.y * keep };
    }
    // The pointer meets her (`shared/contact.ts`): her core is solid, so it pushes her out of its
    // way, as hard as it was moving; her wings it only brushes. Never while she is flying
    // somewhere, nor just after she moved the pointer herself.
    if (flight === null && pointerFrom !== null && t >= settlingUntil && finite(next)) {
      const half = { x: bounds.width / 2, y: bounds.height / 2 };
      const her = { x: next.x + half.x, y: next.y + half.y };
      const give = stance === null ? 1 : KNOCK_TAKEN[stance];
      const out = press(her, knocked, pointerFrom, cursorPoint, dt, give);
      if (out.hit) {
        pushedUntil = t + PUSHED_HOLD_MS;
        next = { x: out.body.x - half.x, y: out.body.y - half.y };
        knocked = out.vel;
        carried = true;
        // Her own flying into the pointer stops against it.
        const nx = out.body.x - cursorPoint.x;
        const ny = out.body.y - cursorPoint.y;
        const nd = Math.hypot(nx, ny) || 1;
        const into = (vel.x * nx + vel.y * ny) / nd;
        if (into < 0) vel = { x: vel.x - (nx / nd) * into, y: vel.y - (ny / nd) * into };
      } else if (brushesWing(pointerFrom, cursorPoint, her)) {
        if (!brushing) {
          const share = (WING_SHARE * give * 1000) / Math.max(dt, 16);
          knocked = { x: knocked.x + (cursorPoint.x - pointerFrom.x) * share, y: knocked.y + (cursorPoint.y - pointerFrom.y) * share };
          carried = true;
        }
        brushing = true;
      } else brushing = onBody(cursorPoint, her);
    }
    // Whatever went wrong upstream, a place that is not a number must never reach the window:
    // Electron throws on it, from a timer, and that takes the whole app down. She stays put,
    // forgets the knock, and the next tick starts again from where the window really is.
    if (!finite(next)) {
      knocked = { x: 0, y: 0 };
      pos = null;
      return still();
    }
    const moved = Math.hypot(next.x - pos.x, next.y - pos.y);
    // Following, she has arrived once she is within a pixel and all but still: easing the last
    // fraction of a pixel would keep her wings beating at nothing.
    const arrived = !carried && (following ? Math.hypot(next.x - target.x, next.y - target.y) < 1 && Math.hypot(vel.x, vel.y) < 5 : settled(next, target));
    if (arrived) vel = { x: 0, y: 0 };
    pos = arrived ? { ...target } : next;
    if (moved > 0 && !stuck) {
      moving = true;
      opts.onSpeed?.((moved * 1000) / dt);
    } else {
      still();
    }

    const x = whole(pos.x);
    const y = whole(pos.y);
    if (x !== applied.x || y !== applied.y) {
      win.setPosition(x, y);
      win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      applied = { x, y };
      opts.onMove?.({ x: x + bounds.width / 2, y: y + bounds.height / 2 });
    }

    if (flight !== null) {
      // Her body, not her window's corner: the window is 100px of mostly transparent aura, and
      // an arrow drawn from its corner points from nowhere the user can see.
      if (!flight.quiet) {
        opts.onFlight?.({
          x: flight.destination.x - (pos.x + bounds.width / 2),
          y: flight.destination.y - (pos.y + bounds.height / 2),
        });
      }

      if (settled(pos, flight.target)) {
        if (flight.arrivedAt === null) flight.arrivedAt = t;
        if (t - flight.arrivedAt >= flight.hold) land();
      }
    }
  };

  /** One tick of reaching for the pointer: flying at it, then carrying it. */
  const reachTick = (cursorPoint: Point, t: number, dt: number, bounds: { x: number; y: number; width: number; height: number }): void => {
    const r = reaching!;
    const how = REACH[r.kind];
    const half = { x: bounds.width / 2, y: bounds.height / 2 };
    const her = { x: pos!.x + half.x, y: pos!.y + half.y };
    const seconds = Math.min(dt, 100) / 1000;
    if (r.startedAt === null) r.startedAt = t;
    let next: Point;
    if (r.dir === null) {
      const dx = cursorPoint.x - her.x;
      const dy = cursorPoint.y - her.y;
      const d = Math.hypot(dx, dy);
      if (t - r.startedAt > REACH_GIVE_UP_MS || d > how.reach * 1.5) {
        reaching = null;
        return;
      }
      const step = Math.min(Math.max(0, d - CORE_PX), how.approach * seconds);
      next = d > 0 ? { x: her.x + (dx / d) * step, y: her.y + (dy / d) * step } : her;
      // She has met it: from here she carries it the way she came.
      if (d - step <= CORE_PX + 0.5) r.dir = d > 0 ? { x: dx / d, y: dy / d } : { x: 0, y: -1 };
    } else {
      const m = Math.min(r.left, how.carry * seconds);
      r.left -= m;
      next = { x: her.x + r.dir.x * m, y: her.y + r.dir.y * m };
      if (m > 0) r.shove(r.dir.x * m, r.dir.y * m);
      if (r.left <= 0) {
        // Done: she bounces off it, and for a moment what the pointer does is still her doing.
        knocked = { x: -r.dir.x * how.recoil, y: -r.dir.y * how.recoil };
        vel = { x: 0, y: 0 };
        settlingUntil = t + REACH_SETTLE_MS;
        reaching = null;
      }
    }
    if (!finite(next)) {
      reaching = null;
      return;
    }
    const moved = Math.hypot(next.x - her.x, next.y - her.y);
    pos = { x: next.x - half.x, y: next.y - half.y };
    if (moved > 0) {
      moving = true;
      opts.onSpeed?.((moved * 1000) / dt);
    }
    const x = whole(pos.x);
    const y = whole(pos.y);
    if (applied === null || x !== applied.x || y !== applied.y) {
      win.setPosition(x, y);
      win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      applied = { x, y };
      opts.onMove?.({ x: x + half.x, y: y + half.y });
    }
  };

  const unsubscribe = cursor.subscribe(tick);

  return {
    setPaused(reason, isPaused) {
      if (isPaused) paused.add(reason);
      else paused.delete(reason);
    },
    isFollowing: () => flight === null && paused.size === 0,
    isFlying: () => flight !== null,
    setLooking(on) {
      if (on === looking) return;
      looking = on;
      if (!on) opts.onLook?.(null);
    },
    setRadius(px) {
      if (Number.isFinite(px) && px >= 0) radius = px;
    },
    setPace(multiplier) {
      if (Number.isFinite(multiplier) && multiplier > 0) pace = multiplier;
    },
    flyTo(point, flyOpts) {
      // A second flight replaces the first rather than queueing behind it: the newer target is
      // the one the user just asked about.
      land();
      const bounds = win.getBounds();
      return new Promise<void>((resolve) => {
        flight = {
          target: centreOn(point, bounds),
          destination: { ...point },
          hold: flyOpts?.hold ?? DEFAULT_HOLD_MS,
          quiet: flyOpts?.quiet === true,
          startedAt: null,
          arrivedAt: null,
          resolve,
        };
      });
    },
    knock(direction, pxPerSec) {
      if (flight !== null || paused.size > 0 || !(pxPerSec > 0) || !Number.isFinite(pxPerSec)) return;
      const d = Math.hypot(direction.x, direction.y);
      if (!(d > 0) || !Number.isFinite(d)) return;
      const taken = pxPerSec * (stance === null ? 1 : KNOCK_TAKEN[stance]);
      knocked = { x: (direction.x / d) * taken, y: (direction.y / d) * taken };
    },
    setStance(next) {
      stance = next;
      startleMs = 0;
      startledUntil = null;
    },
    startle(ms) {
      if (Number.isFinite(ms) && ms > 0 && flight === null && paused.size === 0) startleMs = ms;
    },
    reach(kind, px, shove) {
      if (flight !== null || paused.size > 0 || reaching !== null || !(px > 0) || !Number.isFinite(px)) return false;
      if (win.isDestroyed()) return false;
      const b = win.getBounds();
      const her = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const at = cursor.current();
      if (!finite(at) || Math.hypot(at.x - her.x, at.y - her.y) > REACH[kind].reach) return false;
      reaching = { kind, left: px, dir: null, startedAt: null, shove };
      knocked = { x: 0, y: 0 };
      startledUntil = null;
      return true;
    },
    pushing: () => reaching !== null || clock < settlingUntil,
    abort: land,
    stop() {
      unsubscribe();
      land();
    },
  };
}
