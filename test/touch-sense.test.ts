import { describe, expect, it } from 'vitest';
import type { Point } from '../src/shared/geometry.js';
import type { CursorSource } from '../src/main/cursor.js';
import { attachTouch } from '../src/main/touch.js';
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
});
