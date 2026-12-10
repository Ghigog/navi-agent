import { describe, expect, it } from 'vitest';
import { HIT_MAX_PX, inPieces, mayReach, NO_REACHES, NUDGE_MAX, REACH_GAP_MS, reachFor, reachPx, REACHES_A_MINUTE } from '../src/shared/nuzzle.js';

describe('touching back', () => {
  it('reaches out only from a stance that reaches', () => {
    expect(reachFor('closer')).toBe('nuzzle');
    expect(reachFor('push')).toBe('push');
    expect(reachFor('hit')).toBe('hit');
    expect(reachFor('away')).toBeNull();
    expect(reachFor('still')).toBeNull();
    expect(reachFor(null)).toBeNull();
  });

  it('hits back about as hard as she was hit, harder from someone she dislikes, never across the screen', () => {
    expect(reachPx('hit', 2, 0.5)).toBeGreaterThan(reachPx('hit', 0.3, 0.5));
    expect(reachPx('hit', 1, 0)).toBeGreaterThan(reachPx('hit', 1, 1));
    expect(reachPx('hit', 10, 0)).toBeLessThanOrEqual(HIT_MAX_PX);
    expect(reachPx('hit', Number.NaN, Number.NaN)).toBeGreaterThan(0);
    expect(reachPx('nuzzle', 2, 0)).toBeLessThan(reachPx('hit', 0, 1));
  });

  it('is paced: a gap between two, and only so many a minute', () => {
    let state = NO_REACHES;
    let now = 0;
    let out = mayReach(state, 'nuzzle', now);
    expect(out.ok).toBe(true);
    state = out.state;
    expect(mayReach(state, 'nuzzle', now + REACH_GAP_MS.nuzzle - 1).ok).toBe(false);
    for (let i = 1; i < REACHES_A_MINUTE; i++) {
      now += REACH_GAP_MS.nuzzle + 1;
      out = mayReach(state, 'nuzzle', now);
      expect(out.ok).toBe(true);
      state = out.state;
    }
    expect(mayReach(state, 'hit', now + REACH_GAP_MS.nuzzle + 1).ok).toBe(false);
    expect(mayReach(state, 'hit', now + 60_000).ok).toBe(true);
  });

  it('moves the pointer in pieces the helper takes', () => {
    const pieces = inPieces(30, -40);
    expect(pieces.length).toBe(5);
    for (const p of pieces) expect(Math.hypot(p.dx, p.dy)).toBeLessThanOrEqual(NUDGE_MAX);
    expect(pieces.reduce((s, p) => s + p.dx, 0)).toBeCloseTo(30);
    expect(inPieces(0, 0)).toEqual([]);
  });
});
