/**
 * How you speak to her (emotions.md §6): the remembered manner, what she is told about it, and
 * that it never reaches Courage, Wisdom or Power.
 */

import { describe, expect, it } from 'vitest';
import { turnContext } from '../src/prompt/builder.js';
import { MANNER_MAX_CHARS, mannerLine } from '../src/prompt/manner.js';
import type { PromptContext } from '../src/prompt/types.js';
import { emotionPatterns, evaluate, makeState, type Sentiment } from '../src/shared/emotion.js';
import {
  coerceManner,
  EMPTY_MANNER,
  LIKE_MARGIN,
  LIKE_WINDOW,
  likeOf,
  mannerNow,
  MOOD_MARGIN,
  MOOD_WINDOW,
  moodOf,
  noteManner,
  type Like,
  type Mood,
} from '../src/shared/manner.js';
import { estimateTokens } from '../src/shared/text.js';

const record = (...runs: Array<[Sentiment, number]>): string =>
  runs.reduce((r, [tone, n]) => { for (let i = 0; i < n; i++) r = noteManner(r, tone); return r; }, EMPTY_MANNER);

describe('the record', () => {
  it('is empty for a new Navi, and an empty record is even on both words', () => {
    expect(likeOf(EMPTY_MANNER)).toBe('even');
    expect(moodOf(EMPTY_MANNER)).toBe('even');
  });

  it('keeps the last 50 messages and no more', () => {
    expect(LIKE_WINDOW).toBe(50);
    const r = record(['mean', 10], ['neutral', 50]);
    expect(r).toHaveLength(50);
    // The ten mean messages have fallen out of the window.
    expect(likeOf(r)).toBe('even');
  });

  it('calls them warm when kind leads mean by 5 over the last 50, and harsh the other way', () => {
    expect(LIKE_MARGIN).toBe(5);
    expect(likeOf(record(['kind', 4], ['neutral', 20]))).toBe('even');
    expect(likeOf(record(['kind', 5], ['neutral', 20]))).toBe('warm');
    expect(likeOf(record(['mean', 4], ['neutral', 20]))).toBe('even');
    expect(likeOf(record(['mean', 5], ['neutral', 20]))).toBe('harsh');
    // It is the lead that counts: eight kind against four mean is not warm.
    expect(likeOf(record(['kind', 8], ['mean', 4]))).toBe('even');
    expect(likeOf(record(['kind', 9], ['mean', 4]))).toBe('warm');
  });

  it('reads their mood from the last 5 only: good or short at a lead of 2', () => {
    expect(MOOD_WINDOW).toBe(5);
    expect(MOOD_MARGIN).toBe(2);
    expect(moodOf(record(['kind', 1]))).toBe('even');
    expect(moodOf(record(['kind', 2]))).toBe('good');
    expect(moodOf(record(['mean', 1]))).toBe('even');
    expect(moodOf(record(['mean', 2]))).toBe('short');
    expect(moodOf(record(['mean', 2], ['kind', 1]))).toBe('even');
    // Five neutral messages later the two mean ones are out of the window.
    expect(moodOf(record(['mean', 2], ['neutral', 4]))).toBe('even');
    expect(moodOf(record(['mean', 2], ['neutral', 3]))).toBe('short');
  });

  it('holds a warm person having a bad day as warm, and short today', () => {
    const r = record(['kind', 12], ['neutral', 10], ['mean', 2]);
    expect(likeOf(r)).toBe('warm');
    expect(moodOf(r)).toBe('short');
  });

  it('counts the message in front of her without saving it', () => {
    const r = record(['mean', 1]);
    expect(mannerNow(r, 'mean')).toEqual({ tone: 'mean', like: 'even', mood: 'short' });
    expect(r).toBe('m');
  });

  it('reads anything that is not a record as empty', () => {
    expect(coerceManner(undefined)).toBe('');
    expect(coerceManner(42)).toBe('');
    expect(coerceManner(['k'])).toBe('');
    expect(coerceManner('kxm')).toBe('');
    expect(coerceManner('kmn')).toBe('kmn');
    expect(coerceManner('k'.repeat(80))).toHaveLength(50);
  });
});

describe('what she is told', () => {
  const TONES: Sentiment[] = ['kind', 'mean', 'neutral'];
  const LIKES: Like[] = ['warm', 'even', 'harsh'];
  const MOODS: Mood[] = ['good', 'even', 'short'];

  it('says nothing on a neutral message from an even person', () => {
    expect(mannerLine({ tone: 'neutral', like: 'even', mood: 'even' })).toBe('');
  });

  it('reacts to a kind or mean message', () => {
    expect(mannerLine({ tone: 'kind', like: 'even', mood: 'even' })).toBe('They were just kind to you.');
    expect(mannerLine({ tone: 'mean', like: 'even', mood: 'even' })).toBe('They were just mean to you.');
  });

  it('says what they are like and their mood now when either is not even', () => {
    expect(mannerLine({ tone: 'neutral', like: 'warm', mood: 'short' })).toBe('They are usually warm with you, and short today.');
    expect(mannerLine({ tone: 'neutral', like: 'harsh', mood: 'good' })).toBe('They are usually harsh with you, and kind today.');
    expect(mannerLine({ tone: 'neutral', like: 'warm', mood: 'even' })).toBe('They are usually warm with you.');
    expect(mannerLine({ tone: 'neutral', like: 'even', mood: 'short' })).toBe('They are short with you today.');
    expect(mannerLine({ tone: 'neutral', like: 'even', mood: 'good' })).toBe('They are kind to you today.');
  });

  it('puts the reaction first and drops the mood when both apply', () => {
    expect(mannerLine({ tone: 'mean', like: 'warm', mood: 'short' })).toBe('They were just mean to you. They are usually warm.');
    expect(mannerLine({ tone: 'kind', like: 'harsh', mood: 'good' })).toBe('They were just kind to you. They are usually harsh.');
    // Their mood alone is not repeated beside the reaction that already says it.
    expect(mannerLine({ tone: 'mean', like: 'even', mood: 'short' })).toBe('They were just mean to you.');
  });

  it('never exceeds its budget, in any combination', () => {
    for (const tone of TONES) for (const like of LIKES) for (const mood of MOODS) {
      const line = mannerLine({ tone, like, mood });
      expect(line.length, line).toBeLessThanOrEqual(MANNER_MAX_CHARS);
      expect(line).not.toContain('\n');
    }
  });

  it('keeps the per-turn block one line and within its 60 tokens (§8), whatever the mood', () => {
    const ctx = (over: Partial<PromptContext>): PromptContext => ({ personality: '', tools: [], ...over });
    // The longest weekday and month there are, so the time line is at its widest.
    const now = new Date(2026, 8, 30, 22, 22);
    let worst = 0;
    for (const { low } of emotionPatterns()) for (const loveScore of [-800, -300, 0, 300, 800]) for (const value of [-3, -6, -10]) {
      const emotion = makeState({ ...Object.fromEntries(low.map((d) => [d, value])), loveScore });
      for (const tone of TONES) for (const like of LIKES) for (const mood of MOODS) {
        const block = turnContext(ctx({ emotion, now, manner: { tone, like, mood } }));
        expect(block).not.toContain('\n');
        expect(block.startsWith('(RIGHT_NOW: ')).toBe(true);
        worst = Math.max(worst, estimateTokens(block));
      }
    }
    expect(worst).toBeGreaterThan(40);
    expect(worst).toBeLessThanOrEqual(60);
  });

  it('sits beside the feeling in the block', () => {
    const block = turnContext({ personality: '', tools: [], emotion: makeState(), manner: { tone: 'kind', like: 'even', mood: 'even' } });
    expect(block).toContain('Relationship: acquaintance. They were just kind to you. :RIGHT_NOW)');
  });
});

describe('manner and the three dimensions', () => {
  it('kind and neutral move the Love Meter and nothing else', () => {
    const start = makeState({ courage: 3, wisdom: -4, power: 1, loveScore: 10 });
    for (const [manner, love] of [['kind', 12], ['neutral', 10]] as Array<[Sentiment, number]>) {
      const { state, events } = evaluate(start, { manner });
      expect(events, manner).toEqual([]);
      expect([state.courage, state.wisdom, state.power], manner).toEqual([3, -4, 1]);
      expect(state.levels, manner).toEqual(start.levels);
      expect(state.emotion, manner).toBe(start.emotion);
      expect(state.loveScore, manner).toBe(love);
    }
  });
});
