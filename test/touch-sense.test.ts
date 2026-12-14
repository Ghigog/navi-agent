import { describe, expect, it } from 'vitest';
import type { Point } from '../src/shared/geometry.js';
import type { CursorSource } from '../src/main/cursor.js';
import { attachTouch, SWITCH_HOLD_MS, SWITCH_QUIET_MS } from '../src/main/touch.js';
import type { TouchSignal } from '../src/shared/touch.js';

function fakeCursor() {
  const subscribers = new Set<(p: Point, t: number) => void>();
  let t = 1_000_000;
  const source: CursorSource = {
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    current: () => ({ x: 0, y: 0 }),
    setRate: () => {},
    stop: () => subscribers.clear(),
  };
  return {
    source,
    now: () => t,
    at(p: Point, ms = 33) {
      t += ms;
      for (const fn of subscribers) fn(p, t);
    },
  };
}

// Her body at (600, 400).
const BOUNDS = { x: 550, y: 350, width: 100, height: 100 };

describe('attachTouch', () => {
  it('tells her body at the moment of contact, and lists the run once it has ended', () => {
    const cursor = fakeCursor();
    const signals: TouchSignal[] = [];
    const sense = attachTouch({ cursor: cursor.source, bounds: () => BOUNDS, onSignal: (s) => signals.push(s) });

    for (let x = 300; x <= 900; x += 30) cursor.at({ x, y: 400 });
    // A bump waits out a desktop switch that may still come.
    expect(signals.map((s) => s.type)).toEqual(['impact']);
    for (let i = 0; i < 50 && signals.length < 2; i++) cursor.at({ x: 900, y: 400 });
    expect(signals.map((s) => s.type)).toEqual(['impact', 'touch']);
    // Still going on: the first bump is in the list already.
    expect(sense.recent()[0]?.counts.bump).toBe(1);
    for (let x = 900; x >= 300; x -= 30) cursor.at({ x, y: 400 });

    for (let i = 0; i < 70; i++) cursor.at({ x: 300, y: 400 });
    const [run, ...rest] = sense.recent();
    expect(rest).toEqual([]);
    expect(run?.counts).toEqual({ bump: 2, pat: 0, stroke: 0, hit: 0 });
  });

  it('feels nothing while she has no window', () => {
    const cursor = fakeCursor();
    const signals: TouchSignal[] = [];
    attachTouch({ cursor: cursor.source, bounds: () => null, onSignal: (s) => signals.push(s) });
    for (let x = 300; x <= 900; x += 30) cursor.at({ x, y: 400 });
    expect(signals).toEqual([]);
  });

  it('forgets a bump that a desktop switch came just after, and feels nothing for a moment after it', () => {
    const cursor = fakeCursor();
    const signals: TouchSignal[] = [];
    const lines: string[] = [];
    const sense = attachTouch({ cursor: cursor.source, bounds: () => BOUNDS, onSignal: (s) => signals.push(s), now: cursor.now, log: (l) => lines.push(l) });

    for (let x = 300; x <= 900; x += 30) cursor.at({ x, y: 400 });
    cursor.at({ x: 900, y: 400 }, 300);
    sense.desktopChanged();
    expect(lines.some((l) => l.includes('desktop changed, not felt: bump'))).toBe(true);
    // Straight back across her inside the quiet: not felt.
    for (let x = 900; x >= 300; x -= 60) cursor.at({ x, y: 400 }, 20);
    for (let i = 0; i < 80; i++) cursor.at({ x: 300, y: 400 });
    expect(signals.filter((s) => s.type === 'touch')).toEqual([]);
    expect(sense.recent()).toEqual([]);
    expect(lines.some((l) => l.startsWith('touch: contact, pointer 270,400 -> 300,400'))).toBe(false);
  });

  it('still tells a bump the switch came long after, and feels again once the quiet is over', () => {
    const cursor = fakeCursor();
    const signals: TouchSignal[] = [];
    const sense = attachTouch({ cursor: cursor.source, bounds: () => BOUNDS, onSignal: (s) => signals.push(s), now: cursor.now });

    for (let x = 300; x <= 900; x += 30) cursor.at({ x, y: 400 });
    cursor.at({ x: 900, y: 400 }, SWITCH_HOLD_MS);
    sense.desktopChanged();
    expect(signals.filter((s) => s.type === 'touch')).toHaveLength(1);
    cursor.at({ x: 900, y: 400 }, SWITCH_QUIET_MS);
    for (let x = 900; x >= 300; x -= 30) cursor.at({ x, y: 400 });
    cursor.at({ x: 300, y: 400 }, SWITCH_HOLD_MS);
    expect(signals.filter((s) => s.type === 'touch')).toHaveLength(2);
  });

  it('tells a hit at once, without waiting for a switch', () => {
    const cursor = fakeCursor();
    const signals: TouchSignal[] = [];
    attachTouch({ cursor: cursor.source, bounds: () => BOUNDS, onSignal: (s) => signals.push(s), now: cursor.now });
    // Fast in, and stopped on her.
    for (let x = 200; x <= 600; x += 100) cursor.at({ x, y: 400 }, 16);
    for (let i = 0; i < 12; i++) cursor.at({ x: 600, y: 400 }, 33);
    for (let x = 600; x >= 200; x -= 100) cursor.at({ x, y: 400 }, 16);
    for (let i = 0; i < 8; i++) cursor.at({ x: 200, y: 400 }, 33);
    const told = signals.filter((s) => s.type === 'touch');
    expect(told.map((s) => s.type === 'touch' && s.touch.kind)).toEqual(['hit']);
  });
});
