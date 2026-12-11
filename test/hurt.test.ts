/**
 * Being hurt (emotions.md §6, "Being hurt"): mean words and hits lower how she feels, and a hurt
 * that has not been put right does not mend while she is alone. The clock is passed in.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { ANNOUNCED_LINE, apartBody, HURT_LINE, UNANNOUNCED_LINE } from '../src/shared/apart.js';
import { drift, makeState } from '../src/shared/emotion.js';
import { coerceHurt, HURT_MAX, hurtLess, hurtMore } from '../src/shared/hurt.js';
import { felt, moodFactor } from '../src/shared/longing.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = 1_800_000_000_000;

describe('the count of hurts not put right', () => {
  it('is capped, so the way back is never long', () => {
    let hurt = 0;
    for (let i = 0; i < 20; i++) hurt = hurtMore(hurt);
    expect(hurt).toBe(HURT_MAX);
    for (let i = 0; i < HURT_MAX; i++) hurt = hurtLess(hurt);
    expect(hurt).toBe(0);
    expect(hurtLess(0)).toBe(0);
  });

  it('reads anything stored back as a count in range', () => {
    expect(coerceHurt(undefined)).toBe(0);
    expect(coerceHurt('3')).toBe(0);
    expect(coerceHurt(99)).toBe(HURT_MAX);
    expect(coerceHurt(-2)).toBe(0);
  });
});

describe('time alone and a hurt', () => {
  it('holds all three values where they are, though they may still sink', () => {
    const low = makeState({ courage: -6, wisdom: -5, power: -4, at: T0 });
    const held = drift(low, T0 + 5 * DAY, { hurt: true });
    expect([held.courage, held.wisdom, held.power]).toEqual([-6, -5, -4]);
    const healed = drift(low, T0 + 5 * DAY);
    expect(healed.courage).toBe(0);
    // An enemy's resting point is below a good mood: that still pulls her down.
    const well = makeState({ courage: 5, wisdom: 5, power: 5, loveScore: -400, at: T0 });
    expect(drift(well, T0 + 5 * DAY, { hurt: true }).courage).toBe(-2);
  });

  it('does not ease a grudge', () => {
    expect(felt({ love: -400, elapsedMs: 5 * DAY, mood: 2 })).toBeGreaterThan(-400);
    expect(felt({ love: -400, elapsedMs: 5 * DAY, mood: 2, hurt: true })).toBe(-400);
    // Fondness still sours as it would: only the easing of a grudge is held.
    expect(felt({ love: 400, elapsedMs: 5 * DAY, mood: 2, hurt: true })).toBe(felt({ love: 400, elapsedMs: 5 * DAY, mood: 2 }));
  });

  it('is a worse way to be left', () => {
    expect(moodFactor('sadness', false, true)).toBe(2.5);
  });
});

describe('the store', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-hurt-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('insulted, hit and left for five days, she is no better when they come back', () => {
    let now = T0;
    const emotion = createEmotionStore(dir, () => now, () => {});
    emotion.record({ manner: 'mean' });
    emotion.record({ manner: 'mean' });
    emotion.wasHit('fled');
    const left = emotion.load();
    expect(emotion.hurt()).toBe(3);
    expect(left.loveScore).toBe(-31);
    expect(left.emotion).toBe('oblivion');

    now += 5 * DAY;
    const back = emotion.load();
    expect([back.courage, back.wisdom, back.power]).toEqual([left.courage, left.wisdom, left.power]);
    expect(back.loveScore).toBe(-31);
  });

  it('kindness puts it right, and then time heals again', () => {
    let now = T0;
    const emotion = createEmotionStore(dir, () => now, () => {});
    emotion.record({ manner: 'mean' });
    emotion.wasHit('took');
    expect(emotion.hurt()).toBe(2);
    emotion.record({ manner: 'kind' });
    emotion.touched(2);
    expect(emotion.hurt()).toBe(0);
    const before = emotion.load().courage;
    now += 2 * DAY;
    expect(emotion.load().courage).toBeGreaterThan(before);
  });

  it('a press of liked takes one off, and a neutral message takes none', () => {
    const emotion = createEmotionStore(dir, () => T0, () => {});
    emotion.record({ manner: 'mean' });
    emotion.record({ manner: 'neutral' });
    expect(emotion.hurt()).toBe(1);
    emotion.record({ approved: true });
    expect(emotion.hurt()).toBe(0);
  });

  it('keeps the count across a restart and wipes it on reset', () => {
    const emotion = createEmotionStore(dir, () => T0, () => {});
    emotion.wasHit('back');
    expect(createEmotionStore(dir, () => T0, () => {}).hurt()).toBe(1);
    emotion.reset();
    expect(createEmotionStore(dir, () => T0, () => {}).hurt()).toBe(0);
  });
});

describe('what she is handed on their return', () => {
  const back = (standing: { cold?: boolean; hurt?: boolean }, announced: boolean | undefined = false) =>
    apartBody(T0 - 5 * DAY, T0, 'They called Navi useless and hit her.', announced, standing);

  it('below zero is the facts, with nothing to say about missing them', () => {
    expect(back({ cold: true })).toBe('They were last here 5 days ago. Last time: They called Navi useless and hit her.');
    expect(back({ cold: true }, true)).not.toContain(ANNOUNCED_LINE);
  });

  it('with a hurt not put right says so, at any level', () => {
    expect(back({ hurt: true })).toBe(`They were last here 5 days ago. Last time: They called Navi useless and hit her. ${HURT_LINE}`);
    expect(back({ hurt: true })).not.toContain('Say so');
  });

  it('otherwise is as it was', () => {
    expect(back({})).toContain(UNANNOUNCED_LINE);
    expect(back({}, true)).toContain(ANNOUNCED_LINE);
  });
});
