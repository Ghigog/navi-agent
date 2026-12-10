import { describe, expect, it } from 'vitest';
import { touchFromSteering,
  addTouch, crosses, describeEpisode, episodeOver, forceOf, INITIAL_TOUCH, knockSpeed, stepTouch,
  type Touch, type TouchSignal, type TouchState,
} from '../src/shared/touch.js';
import type { Point } from '../src/shared/geometry.js';

const BODY = { x: 600, y: 400 };
const TICK = 33;

/** Plays cursor positions at the app's 30 samples a second, her body standing still. */
function play(points: Point[], from: TouchState = INITIAL_TOUCH, t0 = 0): { state: TouchState; signals: TouchSignal[]; t: number } {
  let state = from;
  let t = t0;
  const signals: TouchSignal[] = [];
  for (const cursor of points) {
    const out = stepTouch(state, { cursor, body: BODY, t });
    state = out.state;
    signals.push(...out.signals);
    t += TICK;
  }
  return { state, signals, t };
}

/** A straight run along y = 400 from `from` to `to`, `step` px a sample. */
const run = (from: number, to: number, step: number): Point[] => {
  const out: Point[] = [];
  for (let x = from; step > 0 ? x <= to : x >= to; x += step) out.push({ x, y: 400 });
  return out;
};
const rest = (at: Point, samples: number): Point[] => Array.from({ length: samples }, () => at);
const touches = (signals: TouchSignal[]): Touch[] => signals.flatMap((s) => (s.type === 'touch' ? [s.touch] : []));

describe('crosses', () => {
  it('catches a path that steps right over her between two samples', () => {
    expect(crosses({ x: 500, y: 400 }, { x: 700, y: 400 }, BODY, 23)).toBe(true);
  });
  it('lets a path that passes beside her go', () => {
    expect(crosses({ x: 500, y: 430 }, { x: 700, y: 430 }, BODY, 23)).toBe(false);
  });
  it('does not count a line that would reach her only if it went on', () => {
    expect(crosses({ x: 400, y: 400 }, { x: 500, y: 400 }, BODY, 23)).toBe(false);
  });
});

describe('forceOf', () => {
  it('is hard at two and a half times the usual speed', () => {
    expect(forceOf(2500, 1000)).toBeCloseTo(1);
  });
  it('never calls a slow hand hard for moving at an ordinary speed', () => {
    expect(forceOf(900, 300)).toBeLessThan(1);
  });
});

describe('stepTouch', () => {
  it('feels a crossing that does not slow as a bump, with the reflex at the moment of contact', () => {
    // 30px a sample is about 900px/s: an ordinary working speed.
    const { signals } = play([...run(300, 900, 30), ...rest({ x: 900, y: 400 }, 8)]);
    const impact = signals.find((s) => s.type === 'impact');
    expect(impact).toMatchObject({ type: 'impact', direction: { x: 1, y: 0 } });
    const [touch, ...more] = touches(signals);
    expect(more).toEqual([]);
    expect(touch?.kind).toBe('bump');
    expect(touch?.force).toBeLessThan(1);
  });

  it('feels a fast cursor that jumps over her in one sample', () => {
    // 120px a sample: no sample ever lands on her 23px body.
    const { signals } = play([...run(300, 900, 120), ...rest({ x: 900, y: 400 }, 8)]);
    expect(touches(signals).map((t) => t.kind)).toEqual(['bump']);
    expect(touches(signals)[0]?.force).toBeGreaterThan(1);
  });

  it('does not take two samples a millisecond apart for a blow', () => {
    // A slow hand resting on her, and a timer that caught up after a stall: one pointer step of
    // 8px lands between samples 1ms apart. That is not 8000 px/s.
    let state = INITIAL_TOUCH;
    const signals: TouchSignal[] = [];
    const feed = (x: number, t: number): void => {
      const out = stepTouch(state, { cursor: { x, y: 400 }, body: BODY, t });
      state = out.state;
      signals.push(...out.signals);
    };
    let t = 0;
    for (let x = 540; x <= 584; x += 4) feed(x, (t += TICK));
    feed(592, (t += 1));
    feed(588, (t += TICK));
    feed(596, (t += 1));
    for (let i = 0; i < 6; i++) feed(596, (t += TICK));
    for (let x = 590; x >= 500; x -= 6) feed(x, (t += TICK));
    for (let i = 0; i < 10; i++) feed(500, (t += TICK));
    expect(touches(signals).map((x) => x.kind)).not.toContain('hit');
  });

  it('feels a slow arrival that stops on her as a pat', () => {
    const { signals } = play([...run(500, 596, 8), ...rest({ x: 596, y: 400 }, 6), ...run(596, 500, -8), ...rest({ x: 500, y: 400 }, 8)]);
    expect(touches(signals).map((t) => t.kind)).toEqual(['pat']);
  });

  it('a fast pass through her that stops further on is a bump, though the knock carries her after the pointer', () => {
    // A flick at about 2700px/s through her, stopping 110px past where she was. She is knocked
    // the same way (`knockSpeed`, slowing as `follow.ts` slows her) and ends up beside the resting
    // pointer. The hand never stopped on her: she flew into it.
    let state = INITIAL_TOUCH;
    let t = 0;
    let body = { ...BODY };
    let knock = 0;
    const signals: TouchSignal[] = [];
    const path = [...run(330, 690, 90), { x: 710, y: 400 }, ...rest({ x: 710, y: 400 }, 30)];
    for (const cursor of path) {
      const out = stepTouch(state, { cursor, body, t });
      state = out.state;
      signals.push(...out.signals);
      for (const s of out.signals) if (s.type === 'impact') knock = knockSpeed(s.speed);
      body = { x: body.x + (knock * TICK) / 1000, y: body.y };
      knock *= Math.exp((-6 * TICK) / 1000);
      t += TICK;
    }
    expect(body.x).toBeGreaterThan(680);
    expect(touches(signals).map((x) => x.kind)).toEqual(['bump']);
  });

  it('feels a fast arrival that stops on her as a hit', () => {
    const { signals } = play([...run(100, 580, 96), ...rest({ x: 580, y: 400 }, 6), ...run(580, 300, -20), ...rest({ x: 300, y: 400 }, 8)]);
    const [touch] = touches(signals);
    expect(touch?.kind).toBe('hit');
    expect(touch?.force).toBeGreaterThanOrEqual(1);
  });

  it('feels going back and forth over her as a stroke, and says so while it is happening', () => {
    const rub = [...run(585, 615, 6), ...run(615, 585, -6), ...run(585, 615, 6), ...run(615, 585, -6), ...run(585, 615, 6)];
    const { signals } = play([...run(500, 585, 10), ...rub, ...run(615, 800, 12), ...rest({ x: 800, y: 400 }, 8)]);
    const stroking = signals.filter((s) => s.type === 'stroking');
    expect(stroking).toEqual([{ type: 'stroking', on: true }, { type: 'stroking', on: false }]);
    expect(touches(signals).map((t) => t.kind)).toEqual(['stroke']);
  });

  it('is not a touch when she drifts onto a cursor that is not moving', () => {
    let state = INITIAL_TOUCH;
    const signals: TouchSignal[] = [];
    for (let i = 0; i < 20; i++) {
      const out = stepTouch(state, { cursor: { x: 600, y: 400 }, body: { x: 700 - i * 5, y: 400 }, t: i * TICK });
      state = out.state;
      signals.push(...out.signals);
    }
    expect(signals).toEqual([]);
  });

  it('feels nothing from a cursor that passes beside her', () => {
    const { signals } = play(run(300, 900, 30).map((p) => ({ x: p.x, y: 440 })));
    expect(signals).toEqual([]);
  });

  it('does not make a movement out of the gap across a sleep', () => {
    const before = play(run(100, 300, 20));
    const out = stepTouch(before.state, { cursor: { x: 900, y: 400 }, body: BODY, t: before.t + 60_000 });
    expect(out.signals).toEqual([]);
  });

  it('learns the hand, so the same speed is harder from a slow hand than a fast one', () => {
    const slow = play(run(0, 2000, 8).map((p) => ({ x: p.x, y: 100 }))).state;
    const fast = play(run(0, 20000, 80).map((p) => ({ x: p.x, y: 100 }))).state;
    expect(slow.usual).toBeLessThan(fast.usual);
    expect(forceOf(3000, slow.usual)).toBeGreaterThan(forceOf(3000, fast.usual));
  });
});

describe('episodes', () => {
  const touch = (kind: Touch['kind'], startedAt: number, force = 0.4, durationMs = 100): Touch =>
    ({ kind, force, speed: 800, direction: { x: 1, y: 0 }, startedAt, durationMs, reversals: 0 });

  it('counts a run of touches as one thing', () => {
    let e = addTouch(null, touch('bump', 0));
    e = addTouch(e, touch('bump', 600, 0.7));
    e = addTouch(e, touch('stroke', 1500, 0.2, 2400));
    expect(e.counts).toEqual({ bump: 2, pat: 0, stroke: 1, hit: 0 });
    expect(e.hardest).toBe(0.7);
    expect(describeEpisode(e)).toBe('2 bumps, 1 stroke · hardest 70% of a hard blow · stroked for 2.4 s');
  });

  it('is over a second and a half after the last touch ended', () => {
    const e = addTouch(null, touch('pat', 1000, 0.2, 300));
    expect(episodeOver(e, 2700)).toBe(false);
    expect(episodeOver(e, 2900)).toBe(true);
  });
});

describe('rough and creeping hands', () => {
  it('takes a hard rubbing back and forth as a hit, never as a stroke', () => {
    const rub = [...run(585, 615, 30), ...run(615, 585, -30), ...run(585, 615, 30), ...run(615, 585, -30), ...run(585, 615, 30), ...run(615, 585, -30), ...run(585, 615, 30)];
    const { signals } = play([...run(500, 585, 10), ...rub, ...run(615, 800, 12), ...rest({ x: 800, y: 400 }, 8)]);
    expect(signals.filter((s) => s.type === 'stroking' && s.on)).toEqual([]);
    const [touch] = touches(signals);
    expect(touch?.kind).toBe('hit');
    expect(touch?.force).toBeGreaterThanOrEqual(1);
  });

  it('feels a hand that creeps onto her a pixel at a time', () => {
    const { signals } = play([...run(560, 600, 1), ...rest({ x: 600, y: 400 }, 12), ...run(600, 700, 10), ...rest({ x: 700, y: 400 }, 8)]);
    expect(signals.filter((s) => s.type === 'impact')).toHaveLength(1);
    expect(touches(signals).map((t) => t.kind)).toEqual(['pat']);
  });
});

describe('steering the mouse together (owner, 9 Dec 2026)', () => {
  it('a hand held on the mouse while she steers is a gentle pat', () => {
    const t = touchFromSteering({ arrived: true, handMs: 800, yank: null }, 10_000);
    expect(t?.kind).toBe('pat');
    expect(t?.durationMs).toBe(800);
    expect(t!.force).toBeLessThan(0.2);
  });

  it('a hand that never moved is not felt', () => {
    expect(touchFromSteering({ arrived: true, handMs: 0, yank: null }, 10_000)).toBeNull();
  });

  it('yanking it away is a hit, at least as hard as a blow', () => {
    const t = touchFromSteering({ arrived: false, handMs: 50, yank: { speed: 5000, direction: { x: 0, y: 1 } } }, 10_000);
    expect(t?.kind).toBe('hit');
    expect(t!.force).toBeGreaterThanOrEqual(1);
    expect(t?.direction).toEqual({ x: 0, y: 1 });
  });
});
