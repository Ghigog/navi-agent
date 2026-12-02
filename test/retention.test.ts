import { describe, expect, it } from 'vitest';
import {
  coerceTrace,
  coreTrace,
  CORE_AT,
  creditFor,
  FORGET_BELOW,
  forgotten,
  forgottenAt,
  FULL_GAP_MS,
  FULL_STRENGTH,
  MIN_CREDIT,
  newTrace,
  stageOf,
  START_HALF_LIFE_MS,
  START_STRENGTH,
  strengthAt,
  use,
} from '../src/shared/retention.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 2, 9);

describe('a new memory', () => {
  it('starts weak and short-term', () => {
    const t = newTrace(T0);
    expect(strengthAt(t, T0)).toBe(START_STRENGTH);
    expect(stageOf(t)).toBe('short-term');
  });

  it('halves every half-life', () => {
    const t = newTrace(T0);
    expect(strengthAt(t, T0 + START_HALF_LIFE_MS)).toBeCloseTo(START_STRENGTH / 2);
    expect(strengthAt(t, T0 + 2 * START_HALF_LIFE_MS)).toBeCloseTo(START_STRENGTH / 4);
  });

  it('is still there the same evening and gone within two days if never used', () => {
    const t = newTrace(T0);
    expect(forgotten(t, T0 + 12 * HOUR)).toBe(false);
    expect(forgotten(t, T0 + 1 * DAY)).toBe(false);
    expect(forgotten(t, T0 + 2 * DAY)).toBe(true);
  });

  it('says when it will be forgotten', () => {
    const t = newTrace(T0);
    const when = forgottenAt(t);
    expect(forgotten(t, when - 1000)).toBe(false);
    expect(forgotten(t, when + 1000)).toBe(true);
    expect(strengthAt(t, when)).toBeCloseTo(FORGET_BELOW);
  });

  it('does not fade when the clock goes backwards', () => {
    expect(strengthAt(newTrace(T0), T0 - DAY)).toBe(START_STRENGTH);
  });
});

describe('a use', () => {
  it('puts it back to full strength and makes it long-term', () => {
    const t = use(newTrace(T0), T0 + HOUR);
    expect(strengthAt(t, T0 + HOUR)).toBe(FULL_STRENGTH);
    expect(stageOf(t)).toBe('long-term');
    expect(t.uses).toBe(1);
  });

  it('makes it fade more slowly, and more slowly again each time', () => {
    const once = use(newTrace(T0), T0 + DAY / 2);
    const twice = use(once, T0 + DAY + DAY / 2);
    expect(once.halfLife).toBeGreaterThan(START_HALF_LIFE_MS);
    expect(twice.halfLife).toBeGreaterThan(once.halfLife);
    expect(forgottenAt(twice) - twice.at).toBeGreaterThan(forgottenAt(once) - once.at);
  });

  it('counts for more the longer it has been since the last one', () => {
    expect(creditFor(0)).toBe(MIN_CREDIT);
    expect(creditFor(FULL_GAP_MS / 2)).toBeGreaterThan(MIN_CREDIT);
    expect(creditFor(FULL_GAP_MS / 2)).toBeLessThan(1);
    expect(creditFor(FULL_GAP_MS)).toBe(1);
    expect(creditFor(30 * DAY)).toBe(1);
    expect(creditFor(-HOUR)).toBe(MIN_CREDIT);
  });

  it('spread over days outlasts the same number in a row', () => {
    let spaced = newTrace(T0);
    let row = newTrace(T0);
    for (let i = 1; i <= 2; i++) {
      spaced = use(spaced, T0 + i * DAY / 2);
      row = use(row, T0 + i * 60_000);
    }
    expect(spaced.credit).toBeGreaterThan(row.credit);
    expect(spaced.halfLife).toBeGreaterThan(row.halfLife);
  });

  it('found twice in a row, it survives a two-day gap that an unused one does not', () => {
    const found = use(use(newTrace(T0), T0 + 60_000), T0 + 120_000);
    expect(forgotten(found, T0 + 2 * DAY)).toBe(false);
    expect(forgotten(newTrace(T0), T0 + 2 * DAY)).toBe(true);
  });
});

describe('core', () => {
  it('is reached by three uses on three days', () => {
    let t = newTrace(T0);
    t = use(t, T0 + DAY);
    t = use(t, T0 + 2 * DAY);
    expect(t.core).toBe(false);
    t = use(t, T0 + 3 * DAY);
    expect(t.core).toBe(true);
    expect(stageOf(t)).toBe('core');
  });

  it('is not reached by three uses in a minute, and is by enough of them', () => {
    let t = newTrace(T0);
    for (let i = 1; i <= 3; i++) t = use(t, T0 + i * 1000);
    expect(t.core).toBe(false);
    for (let i = 4; i <= CORE_AT / MIN_CREDIT; i++) t = use(t, T0 + i * 1000);
    expect(t.core).toBe(true);
  });

  it('never fades', () => {
    const t = coreTrace(T0);
    expect(strengthAt(t, T0 + 3650 * DAY)).toBe(FULL_STRENGTH);
    expect(forgotten(t, T0 + 3650 * DAY)).toBe(false);
    expect(forgottenAt(t)).toBe(Infinity);
  });

  it('stays core when used again', () => {
    const t = use(coreTrace(T0), T0 + DAY);
    expect(t.core).toBe(true);
    expect(t.uses).toBe(1);
  });
});

describe('coerceTrace', () => {
  it('reads back what was written', () => {
    const t = use(newTrace(T0), T0 + DAY);
    expect(coerceTrace(JSON.parse(JSON.stringify(t)))).toEqual(t);
  });

  it('refuses what is not a trace', () => {
    expect(coerceTrace(null)).toBeNull();
    expect(coerceTrace({ strength: 'high' })).toBeNull();
    expect(coerceTrace({ strength: 1, at: T0, halfLife: 0 })).toBeNull();
  });

  it('fills in what an older file left out', () => {
    expect(coerceTrace({ strength: 2, at: T0, halfLife: HOUR })).toEqual({
      strength: FULL_STRENGTH, at: T0, halfLife: HOUR, uses: 0, credit: 0, core: false,
    });
  });
});
