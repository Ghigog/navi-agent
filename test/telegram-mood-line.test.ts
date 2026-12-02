import { describe, expect, it } from 'vitest';
import { moodLine, sameMood } from '../src/telegram/mood-line.js';
import { EMOJI_POOLS } from '../src/shared/emoji.js';

describe('mood line', () => {
  it('shows emoji, emotion and level', () => {
    expect(moodLine({ emotion: 'happiness', relationship: 'friend' }, () => 0)).toBe('😊 Happiness · Friend');
  });

  it('takes the emoji from the emotion\'s §9.2 pool', () => {
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const [emoji] = moodLine({ emotion: 'curiosity', relationship: 'best_friend' }, () => r).split(' ');
      expect(EMOJI_POOLS.curiosity).toContain(emoji);
    }
  });

  it('names every level as emotions.md §5 does', () => {
    const names = ['nemesis', 'enemy', 'acquaintance', 'friend', 'best_friend']
      .map((relationship) => moodLine({ emotion: 'anger', relationship }, () => 0).split(' · ')[1]);
    expect(names).toEqual(['Nemesis', 'Enemy', 'Acquaintance', 'Friend', 'Best Friend']);
  });

  it('compares moods by emotion and level', () => {
    const a = { emotion: 'fear', relationship: 'enemy' };
    expect(sameMood(null, a)).toBe(false);
    expect(sameMood(a, { ...a })).toBe(true);
    expect(sameMood(a, { ...a, relationship: 'friend' })).toBe(false);
  });
});
