import { describe, expect, it } from 'vitest';
import { createFrames, FRAME_FALLBACK_MS } from '../src/renderer/frame.js';

function fake() {
  let clock = 0;
  const rafs = new Map<number, (t: number) => void>();
  const timers = new Map<number, { at: number; cb: () => void }>();
  let ids = 0;
  const frames = createFrames({
    raf: (cb) => (rafs.set(++ids, cb), ids),
    cancelRaf: (h) => void rafs.delete(h),
    setTimer: (cb, ms) => (timers.set(++ids, { at: clock + ms, cb }), ids),
    clearTimer: (h) => void timers.delete(h as number),
    now: () => clock,
  });
  return {
    frames,
    rafs,
    timers,
    paint(t: number) {
      clock = t;
      for (const [h, cb] of [...rafs]) (rafs.delete(h), cb(t));
    },
    advance(ms: number) {
      clock += ms;
      for (const [h, t] of [...timers]) if (t.at <= clock) (timers.delete(h), t.cb());
    },
  };
}

describe('createFrames', () => {
  it('runs on the animation frame and drops its timer', () => {
    const f = fake();
    const got: number[] = [];
    f.frames.request((t) => got.push(t));
    f.paint(16);
    expect(got).toEqual([16]);
    expect(f.timers.size).toBe(0);
  });

  it('runs from the timer when no frame comes, as after swiping to another desktop', () => {
    const f = fake();
    const got: number[] = [];
    f.frames.request((t) => got.push(t));
    f.advance(FRAME_FALLBACK_MS);
    expect(got).toEqual([FRAME_FALLBACK_MS]);
    expect(f.rafs.size).toBe(0);
    // A late frame afterwards does not run it twice.
    f.paint(100);
    expect(got).toHaveLength(1);
  });

  it('keeps a chain going with no frames at all', () => {
    const f = fake();
    let n = 0;
    const step = (): void => {
      if (++n < 10) f.frames.request(step);
    };
    f.frames.request(step);
    for (let i = 0; i < 10; i++) f.advance(FRAME_FALLBACK_MS);
    expect(n).toBe(10);
  });

  it('cancel stops both', () => {
    const f = fake();
    let ran = false;
    const h = f.frames.request(() => (ran = true));
    f.frames.cancel(h);
    f.paint(16);
    f.advance(FRAME_FALLBACK_MS);
    expect(ran).toBe(false);
  });
});
