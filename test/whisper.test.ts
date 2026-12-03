import { describe, expect, it } from 'vitest';
import { LINGER_MAX_MS, LINGER_MIN_MS, lingerMs, pauseAfter, TYPE_RATE, typeStep } from '../src/shared/whisper.js';

describe('the whisper pacing', () => {
  it('types at her own pace when little is waiting', () => {
    expect(typeStep(1, 1000)).toBe(1);
    expect(typeStep(10, 16)).toBeCloseTo((TYPE_RATE + 10 * 0.0015) * 16);
  });

  it('never reveals more than there is, and nothing when nothing is waiting', () => {
    expect(typeStep(5, 10_000)).toBe(5);
    expect(typeStep(0, 16)).toBe(0);
    expect(typeStep(5, 0)).toBe(0);
  });

  it('catches up on a long reply instead of dragging it out', () => {
    // A 600-character reply that arrived at once is on screen in well under three seconds.
    let shown = 0;
    let ms = 0;
    while (shown < 600) {
      shown += typeStep(600 - shown, 16);
      ms += 16;
    }
    expect(ms).toBeLessThan(3000);
  });

  it('leaves a reply up long enough to read, within bounds', () => {
    expect(lingerMs('ok')).toBe(LINGER_MIN_MS);
    expect(lingerMs('word '.repeat(40))).toBe(14_000);
    expect(lingerMs('word '.repeat(500))).toBe(LINGER_MAX_MS);
    expect(lingerMs('   ')).toBe(LINGER_MIN_MS);
  });
});

describe('pauseAfter', () => {
  it('breathes longest at a sentence end, less at a comma, not at all mid-word', () => {
    expect(pauseAfter('.', 0)).toBeGreaterThan(pauseAfter(',', 0));
    expect(pauseAfter(',', 0)).toBeGreaterThan(0);
    expect(pauseAfter('a', 0)).toBe(0);
  });

  it('hurries when a lot is still to come', () => {
    expect(pauseAfter('.', 400)).toBeLessThan(pauseAfter('.', 0) / 5);
  });
});
