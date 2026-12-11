import { describe, expect, it } from 'vitest';
import { makeState, newNavi } from '../src/shared/emotion.js';
import { feelingsGuide, feelingsView, wheelMarks, wheelPoint } from '../src/shared/feelings-view.js';

describe('feelingsView', () => {
  it('shows a new Navi as she is: a little afraid, Courage Low', () => {
    const rows = feelingsView(newNavi());
    expect(rows.map((r) => r.label)).toEqual(['Feeling', 'Love Meter', 'Courage', 'Wisdom', 'Power', 'Colour']);
    expect(rows[0]).toMatchObject({ value: 'A little afraid', detail: 'fear' });
    expect(rows[1]).toMatchObject({ value: '0 of ±1000', detail: 'Acquaintance', fill: 0.5 });
    expect(rows[2]).toMatchObject({ value: '-4 of ±10', detail: 'Low', fill: 0.3 });
    expect(rows[3]).toMatchObject({ value: '0 of ±10', detail: 'High' });
  });

  it('names anger and the colour behind it', () => {
    const s = makeState({ courage: 6, wisdom: 6, power: -7, loveScore: 300 });
    const rows = feelingsView(s);
    expect(rows[0]?.detail).toBe(s.emotion);
    expect(rows[1]?.detail).toBe('Friend');
    expect(rows[4]).toMatchObject({ value: '-7 of ±10', detail: 'Low' });
    expect(rows[5]?.value).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  });
});

describe('the colour guide', () => {
  it('puts each feeling at the colour its High values light', () => {
    const by = Object.fromEntries(wheelMarks().map((m) => [m.emotion, m]));
    expect(by['anger']).toMatchObject({ x: 1, y: 0, color: 'rgb(255, 0, 0)', high: ['power'] });
    expect(by['fear']?.color).toBe('rgb(255, 0, 255)');
    expect(by['pain']?.color).toBe('rgb(0, 255, 0)');
    expect(by['sadness']?.color).toBe('rgb(0, 0, 255)');
    expect(by['happiness']).toMatchObject({ x: 0, y: 0, lightness: 1 });
    expect(by['oblivion']).toMatchObject({ x: 0, y: 0, lightness: 0 });
  });

  it('can show her nearer anger than the fear she feels', () => {
    // Power full, Courage Low, Wisdom at 0 and still High: fear, in a colour close to red.
    const s = makeState({ courage: -4, wisdom: 0, power: 10 });
    const guide = feelingsGuide(s);
    expect(guide.emotion).toBe('fear');
    const dist = (e: string): number => {
      const m = guide.marks.find((k) => k.emotion === e)!;
      return Math.hypot(m.x - guide.point.x, m.y - guide.point.y);
    };
    expect(dist('anger')).toBeLessThan(dist('fear'));
    expect(wheelPoint(s).color).toBe('rgb(255, 77, 128)');
  });
});
