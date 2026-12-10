/**
 * The pointer against her body, with her body moving as it really does: `follow.ts` moves her
 * window and `touch.ts` feels the same samples, as in the app (lesson of 10 Dec 2026: a touch rule
 * tested on a body standing still passed and was wrong).
 */
import { describe, expect, it } from 'vitest';
import type { Point } from '../src/shared/geometry.js';
import { CORE_PX, crossesBody, onBody, press } from '../src/shared/contact.js';
import { createFollow, type FollowWindow } from '../src/main/follow.js';
import { attachTouch } from '../src/main/touch.js';
import type { CursorSource } from '../src/main/cursor.js';
import type { Touch, TouchSignal } from '../src/shared/touch.js';

const FRAME = 1000 / 60;

function world(body: Point, pointer: Point) {
  const subscribers = new Set<(p: Point, t: number) => void>();
  let point = pointer;
  let t = 0;
  const source: CursorSource = {
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    current: () => point,
    setRate: () => {},
    stop: () => subscribers.clear(),
  };
  let bounds = { x: body.x - 50, y: body.y - 50, width: 100, height: 100 };
  const win: FollowWindow = {
    getBounds: () => bounds,
    setPosition: (x, y) => {
      bounds = { ...bounds, x, y };
    },
    isDestroyed: () => false,
  };
  const follow = createFollow({ window: win, cursor: source, radius: 100 });
  const signals: TouchSignal[] = [];
  attachTouch({ cursor: source, bounds: () => bounds, onSignal: (s) => { signals.push(s); }, numb: () => follow.pushing() });
  const her = (): Point => ({ x: bounds.x + 50, y: bounds.y + 50 });
  let closest = Infinity;
  const frame = (): void => {
    t += FRAME;
    for (const fn of subscribers) fn(point, t);
    closest = Math.min(closest, Math.hypot(point.x - her().x, point.y - her().y));
  };
  return {
    follow,
    her,
    signals,
    touches: (): Touch['kind'][] => signals.flatMap((s) => (s.type === 'touch' ? [s.touch.kind] : [])),
    /** The nearest the pointer has come to her middle. */
    closest: () => closest,
    pointer: () => point,
    /** Moves the pointer by (dx, dy) every frame, for `frames` frames. */
    move(dx: number, dy: number, frames: number) {
      for (let i = 0; i < frames; i++) {
        point = { x: point.x + dx, y: point.y + dy };
        frame();
      }
    },
    rest(frames: number) {
      for (let i = 0; i < frames; i++) frame();
    },
    /** What the helper does with a nudge: the real pointer moves. */
    nudge(dx: number, dy: number) {
      point = { x: point.x + dx, y: point.y + dy };
    },
  };
}

describe('her body, as the pointer meets it', () => {
  it('is her core and her four wings, not the air between them', () => {
    const c = { x: 0, y: 0 };
    expect(onBody({ x: 0, y: 0 }, c)).toBe(true);
    expect(onBody({ x: 8, y: 0 }, c)).toBe(true);
    // Up and out along an upper wing, to near its tip.
    expect(onBody({ x: 12, y: -14 }, c)).toBe(true);
    expect(onBody({ x: -12, y: -14 }, c)).toBe(true);
    // Down and out along a lower wing.
    expect(onBody({ x: 9, y: 5 }, c)).toBe(true);
    // Straight above and below her, between the wings, is air; so is well past a wing tip.
    expect(onBody({ x: 0, y: -22 }, c)).toBe(false);
    expect(onBody({ x: 0, y: 18 }, c)).toBe(false);
    expect(onBody({ x: 30, y: -30 }, c)).toBe(false);
    // A fast pointer that steps right over her between two samples still touched her.
    expect(crossesBody({ x: -100, y: 0 }, { x: 100, y: 0 }, c)).toBe(true);
    expect(crossesBody({ x: -100, y: 30 }, { x: 100, y: 30 }, c)).toBe(false);
  });

  it('a press moves her as far as the hand went; a blow throws her and she bounces', () => {
    const soft = press({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: -10, y: 0 }, { x: -8, y: 0 }, FRAME);
    expect(soft.hit).toBe(true);
    expect(soft.body.x).toBeCloseTo(-8 + CORE_PX);
    expect(Math.hypot(soft.vel.x, soft.vel.y)).toBe(0);
    const blow = press({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: -40, y: 0 }, { x: -6, y: 0 }, FRAME);
    expect(blow.vel.x).toBeGreaterThan(1500);
    // Caught off-centre, she slips aside rather than being carried.
    const glance = press({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: -40, y: 7 }, { x: 40, y: 7 }, FRAME);
    expect(glance.body.y).toBeLessThan(0);
    expect(Math.abs(glance.body.x)).toBeLessThan(CORE_PX);
  });
});

describe('pressing the pointer against her, with her body moving', () => {
  it('a gentle press pushes her along with the hand, never into her core, and she stops when it stops', () => {
    const w = world({ x: 600, y: 400 }, { x: 560, y: 400 });
    w.rest(5);
    // 60 px/s, straight into her, for two seconds.
    w.move(1, 0, 120);
    const pushedTo = w.her().x;
    expect(pushedTo).toBeGreaterThan(660);
    expect(w.closest()).toBeGreaterThan(CORE_PX - 1.5);
    w.rest(120);
    expect(Math.abs(w.her().x - pushedTo)).toBeLessThan(4);
    w.move(-3, 0, 60);
    w.rest(30);
    expect(w.touches()).toEqual(['pat']);
  });

  it('pushed aside gently, she stays out of the way for a few seconds before following again', () => {
    const w = world({ x: 600, y: 400 }, { x: 560, y: 400 });
    w.rest(5);
    // Pushed 150 px, well past where she would follow from, then the hand goes back to work.
    w.move(2, 0, 95);
    const pushedTo = w.her();
    w.move(-4, 0, 30);
    w.rest(150);
    expect(Math.hypot(w.her().x - pushedTo.x, w.her().y - pushedTo.y)).toBeLessThan(4);
    w.rest(300);
    expect(Math.hypot(w.her().x - w.pointer().x, w.her().y - w.pointer().y)).toBeLessThan(104);
  });

  it('a brisk hit throws her well clear and is felt as a hit', () => {
    const w = world({ x: 600, y: 400 }, { x: 300, y: 400 });
    w.rest(5);
    // 3000 px/s, stopping about where she was.
    w.move(50, 0, 6);
    w.rest(30);
    expect(w.her().x).toBeGreaterThan(780);
    expect(w.closest()).toBeGreaterThan(CORE_PX - 1.5);
    w.rest(60);
    expect(w.touches()).toEqual(['hit']);
  });

  it('a flick through her that stops further on carries her ahead and is only a bump', () => {
    const w = world({ x: 600, y: 400 }, { x: 330, y: 400 });
    w.rest(5);
    w.move(45, 0, 9);
    w.rest(120);
    expect(w.her().x).toBeGreaterThan(w.pointer().x);
    expect(w.touches()).toEqual(['bump']);
  });

  it('stroking over her wing is a stroke and does not throw her about', () => {
    const w = world({ x: 600, y: 400 }, { x: 560, y: 388 });
    w.rest(5);
    w.move(1, 0, 25);
    const start = w.her();
    for (let i = 0; i < 3; i++) {
      w.move(2, 0, 12);
      w.move(-2, 0, 12);
    }
    w.move(0, -2, 30);
    w.rest(30);
    expect(w.touches()).toContain('stroke');
    expect(Math.hypot(w.her().x - start.x, w.her().y - start.y)).toBeLessThan(40);
  });

  it('a hit while she is flying after the pointer still throws her', () => {
    const w = world({ x: 300, y: 400 }, { x: 320, y: 400 });
    w.rest(5);
    // The hand goes off; she sets off after it.
    w.move(10, 0, 40);
    w.rest(10);
    // It turns and comes back at her, fast.
    const before = w.her().x;
    w.move(-40, 0, 8);
    w.rest(60);
    expect(w.her().x).toBeLessThan(before - 120);
    expect(w.touches().length).toBeGreaterThan(0);
  });
});

describe('touching back', () => {
  it('a hit flies at the pointer and really moves it, then bounces off; her own push is not felt as a touch', () => {
    const w = world({ x: 600, y: 400 }, { x: 680, y: 400 });
    w.rest(5);
    let moved = 0;
    expect(w.follow.reach('hit', 60, (dx, dy) => {
      moved += Math.hypot(dx, dy);
      w.nudge(dx, dy);
    })).toBe(true);
    w.rest(60);
    expect(moved).toBeCloseTo(60, 5);
    expect(w.pointer().x).toBeCloseTo(740, 5);
    expect(w.pointer().y).toBeCloseTo(400, 5);
    expect(w.follow.pushing()).toBe(false);
    // She bounced back off it, and is not sitting on it.
    expect(w.pointer().x - w.her().x).toBeGreaterThan(CORE_PX + 10);
    expect(w.touches()).toEqual([]);
  });

  it('a nuzzle comes up to the pointer slowly and moves it a little', () => {
    const w = world({ x: 600, y: 400 }, { x: 640, y: 400 });
    w.rest(5);
    const at: number[] = [];
    expect(w.follow.reach('nuzzle', 14, (dx, dy) => {
      at.push(w.her().x);
      w.nudge(dx, dy);
    })).toBe(true);
    w.rest(120);
    expect(w.pointer().x).toBeCloseTo(654, 5);
    // Over a good few frames, not one jump: it is seen.
    expect(at.length).toBeGreaterThan(8);
    expect(w.touches()).toEqual([]);
  });

  it('does not reach for a pointer out of reach, nor while she holds still for the chat', () => {
    const w = world({ x: 600, y: 400 }, { x: 900, y: 400 });
    expect(w.follow.reach('hit', 60, () => {})).toBe(false);
    const near = world({ x: 600, y: 400 }, { x: 640, y: 400 });
    near.follow.setPaused('chat', true);
    expect(near.follow.reach('nuzzle', 14, () => {})).toBe(false);
  });
});
