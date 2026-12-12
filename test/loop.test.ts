import { describe, expect, it, vi } from 'vitest';
import { createLoop, REST_FPS } from '../src/renderer/loop.js';

/**
 * Drives the loop over a simulated 60Hz display and reports how many frames were actually
 * drawn, which is the number the ADR's CPU budget depends on.
 */
function run(opts: { idleFps: number; activeFps: number; ms: number; markActiveAt?: number[] }) {
  const drawn: number[] = [];
  // A queue rather than a single slot: it mirrors how rAF actually behaves, and it sidesteps
  // TypeScript narrowing a `let` that is only ever assigned inside a callback.
  const queue: Array<(t: number) => void> = [];

  const loop = createLoop({
    idleFps: opts.idleFps,
    activeFps: opts.activeFps,
    render: (t) => drawn.push(t),
    schedule: (cb) => {
      queue.push(cb);
    },
  });

  loop.start();
  const step = 1000 / 60;
  for (let t = 0; t <= opts.ms; t += step) {
    if (opts.markActiveAt?.some((at) => Math.abs(at - t) < step / 2)) {
      vi.spyOn(performance, 'now').mockReturnValue(t);
      loop.markActive(500);
    }
    queue.shift()?.(t);
  }
  loop.stop();
  vi.restoreAllMocks();
  return drawn;
}

describe('idle throttle (ADR 0001 required mitigation)', () => {
  it('draws roughly idleFps frames per second when nothing is happening', () => {
    const drawn = run({ idleFps: 30, activeFps: 60, ms: 1000 });
    // 30fps over one second, allowing a frame either side for boundary alignment.
    expect(drawn.length).toBeGreaterThanOrEqual(29);
    expect(drawn.length).toBeLessThanOrEqual(32);
  });

  it('halves the drawn frames versus running flat out, which is the point', () => {
    const idle = run({ idleFps: 30, activeFps: 60, ms: 1000 });
    const flat = run({ idleFps: 60, activeFps: 60, ms: 1000 });
    expect(idle.length).toBeLessThan(flat.length * 0.6);
  });

  it('does not drop every other frame when rAF timestamps land just under the interval', () => {
    // The bug this guards: a strict `dt >= interval` compare against a 60Hz clock yields 30fps
    // when you asked for 60.
    const drawn = run({ idleFps: 60, activeFps: 60, ms: 1000 });
    expect(drawn.length).toBeGreaterThanOrEqual(58);
  });

  it('runs at activeFps while marked active', () => {
    const drawn = run({ idleFps: 30, activeFps: 60, ms: 500, markActiveAt: [0] });
    expect(drawn.length).toBeGreaterThanOrEqual(29);
  });

  it('stops drawing after stop()', () => {
    const queue: Array<(t: number) => void> = [];
    const drawn: number[] = [];
    const loop = createLoop({
      idleFps: 30,
      activeFps: 60,
      render: (t) => drawn.push(t),
      schedule: (cb) => {
        queue.push(cb);
      },
    });
    loop.start();
    queue.shift()?.(0);
    const before = drawn.length;
    loop.stop();
    queue.shift()?.(100);
    expect(drawn.length).toBe(before);
  });
});

describe('setRates', () => {
  it('takes effect without restarting the loop', () => {
    // The settings window edits frame rates while the fairy is on screen. A rate that only
    // applied on the next launch would be a control that appears to do nothing.
    const drawn: number[] = [];
    const queue: Array<(t: number) => void> = [];
    const loop = createLoop({
      idleFps: 60,
      activeFps: 60,
      render: (t) => drawn.push(t),
      schedule: (cb) => {
        queue.push(cb);
      },
    });

    loop.start();
    const step = 1000 / 60;
    for (let t = 0; t <= 1000; t += step) queue.shift()?.(t);
    const atSixty = drawn.length;

    loop.setRates(10, 60);
    drawn.length = 0;
    for (let t = 1000; t <= 2000; t += step) queue.shift()?.(t);

    loop.stop();
    expect(atSixty).toBeGreaterThanOrEqual(59);
    expect(drawn.length).toBeLessThanOrEqual(12);
    expect(drawn.length).toBeGreaterThanOrEqual(9);
  });
});

describe('stalled rAF (a change of desktop on macOS)', () => {
  /** A fake clock with one repeating check and one-shot timers, driven by hand. */
  function harness(rest?: { resting: () => boolean }) {
    let clock = 0;
    let rafFired = 0;
    const raf: Array<(t: number) => void> = [];
    const timers: Array<{ at: number; cb: () => void; id: number }> = [];
    let repeat: { cb: () => void; ms: number; next: number } | null = null;
    let ids = 0;
    const drawn: number[] = [];
    const loop = createLoop({
      idleFps: 30,
      activeFps: 60,
      render: (t) => drawn.push(t),
      schedule: (cb) => {
        raf.push(cb);
      },
      ...(rest ? { resting: rest.resting } : {}),
      now: () => clock,
      setTimer: (cb, ms) => {
        const id = ++ids;
        timers.push({ at: clock + ms, cb, id });
        return id;
      },
      clearTimer: (id) => {
        const i = timers.findIndex((x) => x.id === id);
        if (i >= 0) timers.splice(i, 1);
      },
      setRepeat: (cb, ms) => {
        repeat = { cb, ms, next: ms };
        return 1;
      },
      clearRepeat: () => {
        repeat = null;
      },
    });
    /** Advances the clock to `to`, firing timers as they fall due; rAF fires only if `rafAlive`. */
    const advance = (to: number, rafAlive: boolean) => {
      const step = 1000 / 60;
      for (let t = clock; t <= to; t += 1) {
        clock = t;
        if (repeat && t >= repeat.next) {
          repeat.next += repeat.ms;
          repeat.cb();
        }
        for (const due of timers.filter((x) => x.at <= t)) {
          timers.splice(timers.indexOf(due), 1);
          due.cb();
        }
        if (rafAlive && Math.abs((t % step) - 0) < 1) {
          const pending = raf.splice(0);
          rafFired += pending.length;
          for (const cb of pending) cb(t);
        }
      }
    };
    return { loop, drawn, advance, raf, rafFired: () => rafFired, clock: () => clock };
  }

  it('keeps drawing from a timer when rAF stops, and hands back to rAF when it returns', () => {
    const h = harness();
    h.loop.start();
    h.advance(1000, true);
    const live = h.drawn.length;
    expect(live).toBeGreaterThanOrEqual(28);

    h.drawn.length = 0;
    h.advance(2000, false);
    // Lost no more than the stall window, then back to about the idle rate.
    expect(h.drawn.length).toBeGreaterThanOrEqual(20);
    expect(h.drawn.length).toBeLessThanOrEqual(32);

    h.drawn.length = 0;
    h.advance(3000, true);
    // One chain once rAF is back, not one per timer frame that asked for it.
    expect(h.raf.length).toBeLessThanOrEqual(1);
    expect(h.drawn.length).toBeGreaterThanOrEqual(28);
    expect(h.drawn.length).toBeLessThanOrEqual(32);
    h.loop.stop();
  });

  it('draws nothing from the timer after stop()', () => {
    const h = harness();
    h.loop.start();
    h.advance(100, true);
    h.loop.stop();
    h.drawn.length = 0;
    h.advance(2000, false);
    expect(h.drawn).toEqual([]);
  });

  describe('resting (dozed off, wings folded)', () => {
    it('draws at REST_FPS from a timer and takes no animation frames', () => {
      const h = harness({ resting: () => true });
      h.loop.start();
      h.advance(100, true);
      const fired = h.rafFired();
      h.drawn.length = 0;
      h.advance(2100, true);
      expect(h.rafFired()).toBe(fired);
      expect(h.drawn.length).toBeGreaterThanOrEqual(2 * REST_FPS - 1);
      expect(h.drawn.length).toBeLessThanOrEqual(2 * REST_FPS + 1);
      h.loop.stop();
    });

    it('goes back to rAF and its full rate the moment she is marked active', () => {
      const h = harness({ resting: () => true });
      h.loop.start();
      h.advance(1000, true);
      vi.spyOn(performance, 'now').mockImplementation(() => h.clock());
      h.loop.markActive(500);
      h.drawn.length = 0;
      h.advance(1400, true);
      // Far past the 1-2 frames resting would have drawn in that time.
      expect(h.drawn.length).toBeGreaterThanOrEqual(12);
      vi.restoreAllMocks();
      h.loop.stop();
    });

    it('wakes within one rest frame when she stops resting on her own', () => {
      let resting = true;
      const h = harness({ resting: () => resting });
      h.loop.start();
      h.advance(1000, true);
      resting = false;
      h.drawn.length = 0;
      h.advance(2000, true);
      // At most one rest interval lost, then the idle rate.
      expect(h.drawn.length).toBeGreaterThanOrEqual(20);
    });

    it('is not mistaken for a stalled rAF', () => {
      const h = harness({ resting: () => true });
      h.loop.start();
      h.advance(100, true);
      h.drawn.length = 0;
      h.advance(3100, false);
      expect(h.drawn.length).toBeLessThanOrEqual(3 * REST_FPS + 1);
      h.loop.stop();
    });
  });
});
