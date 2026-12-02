import { describe, expect, it } from 'vitest';
import { createBridge, AWAY_LIGHT, DIMMED_OPACITY } from '../src/renderer/android-fairy.js';

function setup() {
  const calls: string[] = [];
  const tints: unknown[] = [];
  const emojis: string[] = [];
  const glows: string[] = [];
  const lights: unknown[] = [];
  const rates: number[][] = [];
  const canvas = { style: { opacity: '' } };
  const bridge = createBridge({
    fairy: {
      setTint: (c) => tints.push(c),
      setStatusLight: (l) => lights.push(l),
      setPointer: () => {},
      showEmoji: (c) => emojis.push(c),
      react: (r) => glows.push(r),
    },
    loop: {
      start: () => calls.push('start'),
      stop: () => calls.push('stop'),
      markActive: () => calls.push('active'),
      setRates: (i, a) => rates.push([i, a]),
    },
    canvas,
  });
  const emotion = (emotion: string, tint = { r: 1, g: 2, b: 3 }) =>
    bridge.event(JSON.stringify({ type: 'emotion', emotion, tint }));
  return { bridge, calls, tints, emojis, glows, lights, rates, canvas, emotion };
}

describe('android fairy bridge', () => {
  it('passes the event tint straight to the fairy', () => {
    const t = setup();
    t.emotion('happiness', { r: 10, g: 20, b: 30 });
    expect(t.tints).toEqual([{ r: 10, g: 20, b: 30 }]);
  });

  it('answers a kind or mean message with its emoji and a glow or dim', () => {
    const t = setup();
    t.emotion('fear');
    t.bridge.event(JSON.stringify({ type: 'start' }));
    t.bridge.event(JSON.stringify({ type: 'emotion', emotion: 'fear', tint: { r: 1, g: 2, b: 3 }, reaction: 'kind' }));
    // A change later in the same turn adds no second emoji.
    t.emotion('happiness');
    expect(t.glows).toEqual(['kind']);
    expect(t.emojis).toHaveLength(1);
    expect(['💖', '🥰', '✨']).toContain(t.emojis[0]);
    // Her tint is what core sent throughout: the glow is the fairy's, and passes.
    expect(t.tints).toEqual([{ r: 1, g: 2, b: 3 }, { r: 1, g: 2, b: 3 }, { r: 1, g: 2, b: 3 }]);
  });

  it('floats an emoji when the intensity steps up', () => {
    const t = setup();
    for (const intensity of [1, 2]) {
      t.bridge.event(JSON.stringify({ type: 'emotion', emotion: 'fear', tint: { r: 1, g: 2, b: 3 }, intensity }));
    }
    expect(t.emojis).toHaveLength(1);
  });

  it('floats an emoji only when the emotion changes, not for the first reading', () => {
    const t = setup();
    t.emotion('curiosity');
    expect(t.emojis).toEqual([]);
    t.emotion('happiness');
    expect(t.emojis).toHaveLength(1);
    t.emotion('happiness');
    expect(t.emojis).toHaveLength(1);
  });

  it('dims with a grey light away from core and restores on live', () => {
    const t = setup();
    expect(t.canvas.style.opacity).toBe(DIMMED_OPACITY);
    t.bridge.linkState('live');
    expect(t.canvas.style.opacity).toBe('1');
    expect(t.lights.at(-1)).toBeNull();
    t.bridge.linkState('reconnecting');
    expect(t.canvas.style.opacity).toBe('0.45');
    expect(t.lights.at(-1)).toEqual(AWAY_LIGHT);
    t.bridge.linkState('live');
    expect(t.canvas.style.opacity).toBe('1');
  });

  it('runs at the idle rate only while not live', () => {
    const t = setup();
    t.bridge.rates(10, 40);
    expect(t.rates.at(-1)).toEqual([10, 10]);
    t.bridge.linkState('live');
    expect(t.rates.at(-1)).toEqual([10, 40]);
  });

  it('drives the working light on start and done, but grey wins while away', () => {
    const t = setup();
    t.bridge.linkState('live');
    t.bridge.event('{"type":"start"}');
    expect(t.lights.at(-1)).toMatchObject({ pulsing: true });
    t.bridge.event('{"type":"done"}');
    expect(t.lights.at(-1)).toBeNull();
    t.bridge.linkState('connecting');
    t.bridge.event('{"type":"start"}');
    expect(t.lights.at(-1)).toEqual(AWAY_LIGHT);
  });

  it('stops the loop while hidden and starts it again when shown', () => {
    const t = setup();
    t.bridge.visible(false);
    expect(t.calls).toEqual(['stop']);
    t.bridge.linkState('live');
    t.emotion('happiness');
    t.bridge.visible(false);
    expect(t.calls).toEqual(['stop']); // no wake-ups, no second stop
    t.bridge.visible(true);
    expect(t.calls).toEqual(['stop', 'start', 'active']);
  });

  it('ignores malformed events', () => {
    const t = setup();
    expect(() => t.bridge.event('not json')).not.toThrow();
  });

  it('shines the skill light when core says a skill ran, and a failure ends differently (NAV-176)', () => {
    const t = setup();
    t.bridge.linkState('live');
    t.bridge.event(JSON.stringify({ type: 'start' }));
    t.bridge.event(JSON.stringify({ type: 'tool', name: 'notes', state: 'start' }));
    expect(t.lights.at(-1)).toMatchObject({ r: 168, g: 85, b: 247, pulsing: true });
    t.bridge.event(JSON.stringify({ type: 'tool', name: 'notes', state: 'fail' }));
    expect(t.lights.at(-1)).toMatchObject({ pulsing: false });
    expect(t.lights.at(-1)).not.toMatchObject({ g: 191 });
  });

  it('a turn of words alone never shows the skill light (NAV-176)', () => {
    const t = setup();
    t.bridge.linkState('live');
    t.bridge.event(JSON.stringify({ type: 'start' }));
    t.bridge.event(JSON.stringify({ type: 'delta', text: 'I saved it.' }));
    t.bridge.event(JSON.stringify({ type: 'done', text: 'I saved it.', cancelled: false }));
    expect(t.lights.some((l) => (l as { g?: number } | null)?.g === 191)).toBe(false);
  });
});
