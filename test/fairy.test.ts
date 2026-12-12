import { describe, expect, it } from 'vitest';
import { createFairy, DOZE_AFTER_MS, DOZING_OPACITY, lightFor, POINTER_TIP } from '../src/renderer/fairy.js';

/**
 * A canvas with just enough surface for `createFairy`'s constructor path, so the sizing rules
 * can be tested without a DOM. Only `scale` is called before the first frame.
 */
function stubCanvas() {
  const scaled: number[][] = [];
  const canvas = {
    width: 0,
    height: 0,
    style: {} as Record<string, string>,
    getContext: () => ({
      scale: (x: number, y: number) => {
        scaled.push([x, y]);
      },
    }),
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, raw: canvas, scaled };
}

describe('canvas sizing', () => {
  it('scales the backing store with dpr but lays the element out at the window size', () => {
    const { canvas, raw, scaled } = stubCanvas();
    createFairy(canvas, { size: 100, dpr: 2 });

    // Device pixels, so she is drawn at full Retina resolution.
    expect([raw.width, raw.height]).toEqual([200, 200]);
    // CSS pixels, so she fits the 100px window. This is the pair that has to differ.
    expect([raw.style['width'], raw.style['height']]).toEqual(['100px', '100px']);
    expect(scaled).toEqual([[2, 2]]);
  });

  it('never lays out larger than the window it lives in', () => {
    // The regression: a canvas with no CSS size lays out at its attribute size. On a Retina
    // display that made her a 400px element inside a 200px window, and the overlay showed her
    // top-left quarter. Every automated run is dpr 1, where the two numbers are equal and the
    // bug is invisible — so it survived to the first launch on a real display.
    for (const dpr of [1, 2, 3]) {
      const { canvas, raw } = stubCanvas();
      createFairy(canvas, { size: 100, dpr });

      expect(raw.style['width']).toBe('100px');
      expect(raw.width).toBe(100 * dpr);
    }
  });

  it('honours a size other than the default', () => {
    const { canvas, raw } = stubCanvas();
    createFairy(canvas, { size: 120, dpr: 2 });
    expect([raw.width, raw.style['width']]).toEqual([240, '120px']);
  });
});

/** A canvas that records the drawing calls, so a frame can be inspected rather than watched. */
function recordingCanvas() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const record = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args });
  };
  const ctx: Record<string, unknown> = {
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    setLineDash: record('setLineDash'),
    bezierCurveTo: record('bezierCurveTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    stroke: record('stroke'),
    clearRect: record('clearRect'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    arc: record('arc'),
    ellipse: record('ellipse'),
    fill: record('fill'),
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    rotate: record('rotate'),
    scale: record('scale'),
  };
  const canvas = { width: 0, height: 0, style: {} as Record<string, string>, getContext: () => ctx };
  return { canvas: canvas as unknown as HTMLCanvasElement, calls, ctx };
}

describe('the glow and dim when she is spoken to (emotions.md §9.1)', () => {
  /** The alpha of the halo's centre on one frame: the first colour stop of the frame's first gradient. */
  function haloAt(reaction: 'kind' | 'mean' | null, age: number): number {
    const { canvas, ctx } = recordingCanvas();
    let first: string | null = null;
    ctx['createRadialGradient'] = () => ({ addColorStop: (_at: number, colour: string) => { first ??= colour; } });
    const fairy = createFairy(canvas, { size: 100, dpr: 1, tint: { r: 120, g: 160, b: 200 } });
    if (reaction) fairy.react(reaction);
    fairy.draw(1000, 16);
    first = null;
    fairy.draw(1000 + age, 16);
    return Number(/,([\d.]+)\)$/.exec(first ?? '')?.[1]);
  }

  it('brightens for kind, dims for mean, and returns to the brightness her tint gives', () => {
    const rest = haloAt(null, 400);
    expect(haloAt('kind', 400)).toBeGreaterThan(rest);
    expect(haloAt('mean', 400)).toBeLessThan(rest);
    expect(haloAt('kind', 5000)).toBe(rest);
    expect(haloAt('mean', 5000)).toBe(rest);
  });
});

describe('the pointing arrow (NAV-103)', () => {
  /** The arrow is the only path in a frame that starts at its tip; the wings start at her core. */
  const arrowFrames = (calls: Array<{ op: string; args: unknown[] }>) =>
    calls.filter((c) => c.op === 'moveTo' && c.args[0] === POINTER_TIP);

  it('draws nothing when she is not pointing', () => {
    const { canvas, calls } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });
    fairy.draw(0, 16);
    expect(arrowFrames(calls)).toHaveLength(0);
  });

  it('aims along the direction it is given', () => {
    const { canvas, calls } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });

    fairy.setPointer({ x: 0, y: 300 });
    fairy.draw(0, 16);

    // Straight down is a quarter turn, and the tip sits on the far edge of her aura. The last
    // rotation in the frame is the arrow's; the earlier ones are her wings flapping.
    const rotation = calls.filter((c) => c.op === 'rotate').at(-1);
    expect(rotation?.args[0]).toBeCloseTo(Math.PI / 2, 6);
    expect(arrowFrames(calls)[0]?.args).toEqual([POINTER_TIP, 0]);
  });

  it('stops drawing once she has arrived, so it never points at itself', () => {
    const { canvas, calls } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });

    fairy.setPointer({ x: 1, y: 1 });
    fairy.draw(0, 16);
    expect(arrowFrames(calls)).toHaveLength(0);
  });

  it('clears when the flight ends', () => {
    const { canvas, calls } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });

    fairy.setPointer({ x: 0, y: 300 });
    fairy.draw(0, 16);
    expect(arrowFrames(calls)).toHaveLength(1);

    fairy.setPointer(null);
    fairy.draw(16, 16);
    expect(arrowFrames(calls)).toHaveLength(1);
  });
});

describe('settling', () => {
  /** Runs frames at 60fps from `from` to `to`, as the loop would. */
  function run(fairy: ReturnType<typeof createFairy>, from: number, to: number) {
    for (let t = from; t <= to; t += 16) fairy.draw(t, 16);
  }

  it('dims once nothing has needed her for a while, and wakes when stirred', () => {
    const { canvas, ctx } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });

    run(fairy, 0, 1000);
    expect(ctx['globalAlpha']).toBeCloseTo(1, 2);

    run(fairy, 1000, DOZE_AFTER_MS + 20_000);
    expect(ctx['globalAlpha']).toBeCloseTo(DOZING_OPACITY, 2);

    fairy.stir();
    run(fairy, DOZE_AFTER_MS + 20_000, DOZE_AFTER_MS + 21_500);
    expect(ctx['globalAlpha']).toBeCloseTo(1, 2);
  });

  it('folds her wings and rests once she has dozed off, and opens them when stirred', () => {
    const { canvas } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });

    run(fairy, 0, 1000);
    expect(fairy.resting()).toBe(false);

    run(fairy, 1000, DOZE_AFTER_MS + 20_000);
    expect(fairy.resting()).toBe(true);

    fairy.stir();
    fairy.draw(DOZE_AFTER_MS + 20_016, 16);
    expect(fairy.resting()).toBe(false);
  });

  it('never rests while something is playing', () => {
    const { canvas } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });
    fairy.setStatusLight({ r: 255, g: 191, b: 0, pulsing: true });
    run(fairy, 0, DOZE_AFTER_MS + 20_000);
    expect(fairy.resting()).toBe(false);
  });

  it('never settles while she is working', () => {
    // NAV-91: the amber light must be plain whenever a write is in flight.
    const { canvas, ctx } = recordingCanvas();
    const fairy = createFairy(canvas, { size: 100, dpr: 1 });
    fairy.setStatusLight({ r: 255, g: 191, b: 0, pulsing: true });

    run(fairy, 0, DOZE_AFTER_MS + 20_000);
    expect(ctx['globalAlpha']).toBeCloseTo(1, 2);
  });
});

describe('lightFor', () => {
  it('keeps the hue luminous and moves darkness into a fainter glow', () => {
    const bright = lightFor({ r: 0, g: 0, b: 255 });
    const dim = lightFor({ r: 0, g: 0, b: 115 });
    expect(dim.hue).toEqual(bright.hue);
    expect(dim.glow).toBeLessThan(bright.glow);
  });

  it('never goes fully dark, so she can always be found', () => {
    expect(lightFor({ r: 0, g: 0, b: 0 }).glow).toBeGreaterThan(0);
  });
});
