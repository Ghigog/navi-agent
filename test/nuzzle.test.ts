import { describe, expect, it } from 'vitest';
import { NO_NUZZLES, nuzzle, NUZZLE_GAP_MS, NUZZLE_MAX_PX, NUZZLE_MIN_PX, NUZZLE_REACH_PX, NUZZLES_A_MINUTE } from '../src/shared/nuzzle.js';

const body = { x: 500, y: 500 };

describe('the nuzzle', () => {
  it('pushes the pointer away from her middle, harder the nearer it is', () => {
    const near = nuzzle(NO_NUZZLES, { cursor: { x: 506, y: 500 }, body, now: 0 }).push;
    const edge = nuzzle(NO_NUZZLES, { cursor: { x: 500 + NUZZLE_REACH_PX, y: 500 }, body, now: 0 }).push;
    expect(near).toEqual({ x: 7, y: 0 });
    expect(edge).toEqual({ x: NUZZLE_MIN_PX, y: 0 });
    const diagonal = nuzzle(NO_NUZZLES, { cursor: { x: 480, y: 520 }, body, now: 0 }).push;
    expect(diagonal!.x).toBeLessThan(0);
    expect(diagonal!.y).toBeGreaterThan(0);
    expect(Math.hypot(diagonal!.x, diagonal!.y)).toBeLessThanOrEqual(NUZZLE_MAX_PX + 1);
  });

  it('pushes up when the pointer is dead centre, and not at all out of reach', () => {
    expect(nuzzle(NO_NUZZLES, { cursor: body, body, now: 0 }).push).toEqual({ x: 0, y: -NUZZLE_MAX_PX });
    expect(nuzzle(NO_NUZZLES, { cursor: { x: 500 + NUZZLE_REACH_PX + 1, y: 500 }, body, now: 0 }).push).toBeNull();
  });

  it('is paced: a gap between two, and only so many a minute', () => {
    let state = NO_NUZZLES;
    let now = 0;
    const at = () => ({ cursor: { x: 510, y: 500 }, body, now });
    let out = nuzzle(state, at());
    expect(out.push).not.toBeNull();
    state = out.state;
    now += NUZZLE_GAP_MS - 1;
    expect(nuzzle(state, at()).push).toBeNull();
    for (let i = 1; i < NUZZLES_A_MINUTE; i++) {
      now += NUZZLE_GAP_MS + 1;
      out = nuzzle(state, at());
      expect(out.push).not.toBeNull();
      state = out.state;
    }
    now += NUZZLE_GAP_MS + 1;
    expect(nuzzle(state, at()).push).toBeNull();
    now += 60_000;
    expect(nuzzle(state, at()).push).not.toBeNull();
  });
});
