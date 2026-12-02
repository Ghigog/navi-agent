/**
 * Floating emoji notifications (emotions.md §9.2).
 *
 * Navi has no face. Her state reaches the user through her colour and through these, and colour
 * alone is a few degrees of hue nobody notices while reading — so this is most of what makes
 * the emotion engine legible rather than internal.
 */

import { describe, expect, it } from 'vitest';
import {
  EMOJI_HOLD_MS, EMOJI_POOLS, EMOJI_TOTAL_MS, EMOJI_TRACK_START, emojiFor, glowAt, GLOW_TOTAL_MS,
  REACTION_POOLS, trackEmoji, type EmojiEvent, type EmojiTrack,
} from '../src/shared/emoji.js';
import { emotionPatterns } from '../src/shared/emotion.js';

describe('the pools', () => {
  it('carries one for every emotion the engine can derive', () => {
    // Derived rather than listed, so an emotion added to the engine fails here rather than
    // silently having no emoji.
    const emotions = emotionPatterns().map((p) => p.emotion);
    expect(Object.keys(EMOJI_POOLS).sort()).toEqual([...emotions].sort());
    for (const emotion of emotions) expect(EMOJI_POOLS[emotion].length, emotion).toBeGreaterThan(0);
  });

  it('matches the table in emotions.md §9.2', () => {
    expect(EMOJI_POOLS.happiness).toEqual(['😊', '🌟', '💛', '🎉']);
    expect(EMOJI_POOLS.curiosity).toEqual(['🤔', '👀', '🔍', '💡']);
    expect(EMOJI_POOLS).not.toHaveProperty('serenity');
    expect(EMOJI_POOLS.anger).toEqual(['😠', '🔥', '⚡', '😤']);
    expect(EMOJI_POOLS.oblivion).toEqual(['😶‍🌫️', '🕳️', '⬛', '😑']);
  });

  it('holds for the second the spec asks for', () => {
    expect(EMOJI_HOLD_MS).toBe(1000);
    expect(EMOJI_TOTAL_MS).toBeGreaterThan(EMOJI_HOLD_MS);
  });
});

describe('emojiFor', () => {
  it('shows nothing when the emotion has not changed', () => {
    // An emoji on every turn is wallpaper; one on a change is a reaction.
    expect(emojiFor('happiness', 'happiness')).toBeNull();
  });

  it('shows one from the new emotion’s pool on a change', () => {
    const char = emojiFor('happiness', 'anger', () => 0);
    expect(char).toBe(EMOJI_POOLS.anger[0]);
  });

  it('picks across the whole pool', () => {
    const picks = new Set([0, 0.3, 0.6, 0.99].map((r) => emojiFor('happiness', 'sadness', () => r)));
    expect(picks.size).toBe(EMOJI_POOLS.sadness.length);
  });

  it('never runs off the end of a pool on a random of exactly 1', () => {
    expect(emojiFor('happiness', 'pain', () => 1)).toBe(EMOJI_POOLS.pain.at(-1));
  });

  it('shows one on the first reading of a session', () => {
    // She has just woken up and felt something. A user watching her load should see it.
    expect(emojiFor(null, 'boredom')).not.toBeNull();
  });
});

describe('trackEmoji (emotions.md §9.2)', () => {
  const emotion = (name: string, intensity?: number, reaction?: 'kind' | 'mean'): EmojiEvent =>
    ({ type: 'emotion', emotion: name, ...(intensity === undefined ? {} : { intensity }), ...(reaction ? { reaction } : {}) });
  /** Runs the events through and returns the emoji each one called for. */
  const run = (events: EmojiEvent[], random: () => number = () => 0): Array<string | null> => {
    let track: EmojiTrack = EMOJI_TRACK_START;
    return events.map((e) => {
      const out = trackEmoji(track, e, random);
      track = out.track;
      return out.char;
    });
  };

  it('matches the kind and mean pools in the table', () => {
    expect(REACTION_POOLS.kind).toEqual(['💖', '🥰', '✨']);
    expect(REACTION_POOLS.mean).toEqual(['🥺', '😞']);
  });

  it('shows nothing for the first reading, then one on a change of emotion', () => {
    expect(run([emotion('fear', 1), emotion('fear', 1), emotion('happiness', 0)]))
      .toEqual([null, null, EMOJI_POOLS.happiness[0]]);
  });

  it('shows one when the intensity steps up, and none when it steps down', () => {
    expect(run([emotion('fear', 1), emotion('fear', 2), emotion('fear', 3), emotion('fear', 1)]))
      .toEqual([null, EMOJI_POOLS.fear[0], EMOJI_POOLS.fear[0], null]);
  });

  it('takes a core that sends no intensity as no step', () => {
    expect(run([emotion('fear'), emotion('fear', 3), emotion('fear')])).toEqual([null, null, null]);
  });

  it('shows a kind or mean emoji from its own pool, even on the first reading', () => {
    expect(run([emotion('fear', 1, 'kind')])).toEqual(['💖']);
    expect(run([emotion('fear', 1, 'mean')], () => 0.99)).toEqual(['😞']);
    const picks = new Set([0, 0.4, 0.8].map((r) => run([emotion('fear', 1, 'kind')], () => r)[0]));
    expect(picks.size).toBe(REACTION_POOLS.kind.length);
  });

  it('shows one emoji a turn: the kind or mean one wins over a change that follows it', () => {
    const turn = run([
      emotion('fear', 1),
      { type: 'start' },
      emotion('fear', 1, 'mean'),
      // The same turn then changes her emotion, and steps it up: neither is shown.
      emotion('sadness', 2),
      emotion('sadness', 3),
      { type: 'done' },
    ]);
    expect(turn.filter((c) => c !== null)).toEqual(['🥺']);
  });

  it('does not show the swallowed change late, and shows the next real one', () => {
    const chars = run([
      emotion('fear', 1),
      { type: 'start' }, emotion('fear', 1, 'kind'), emotion('happiness', 0), { type: 'done' },
      // Next turn, neutral: she is still happy, so nothing; then a real change.
      { type: 'start' }, emotion('happiness', 0), emotion('curiosity', 1), { type: 'done' },
    ]);
    expect(chars.filter((c) => c !== null)).toEqual(['💖', EMOJI_POOLS.curiosity[0]]);
  });

  it('shows a change outside a turn (liked / not liked) after a turn that reacted', () => {
    const chars = run([
      emotion('fear', 1),
      { type: 'start' }, emotion('fear', 1, 'kind'), emotion('fear', 1), { type: 'done' },
      emotion('happiness', 0),
    ]);
    expect(chars.at(-1)).toBe(EMOJI_POOLS.happiness[0]);
  });
});

describe('the glow and dim (emotions.md §9.1)', () => {
  it('brightens for kind and dims for mean', () => {
    expect(glowAt('kind', 300)).toBe(1);
    expect(glowAt('mean', 300)).toBe(-1);
  });

  it('is brief, and ends exactly where it began', () => {
    expect(GLOW_TOTAL_MS).toBeLessThanOrEqual(2000);
    for (const reaction of ['kind', 'mean'] as const) {
      expect(glowAt(reaction, -1)).toBe(0);
      expect(glowAt(reaction, 0) === 0).toBe(true);
      expect(glowAt(reaction, GLOW_TOTAL_MS)).toBe(0);
      expect(glowAt(reaction, GLOW_TOTAL_MS + 5000)).toBe(0);
      expect(Math.abs(glowAt(reaction, GLOW_TOTAL_MS - 1))).toBeLessThan(0.01);
    }
  });
});
