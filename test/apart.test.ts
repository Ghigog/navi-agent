import { describe, expect, it } from 'vitest';
import { apartBody, apartLine, FIRST_MEETING, LAST_TIME_MAX_CHARS, lastTimeLine, spanWords } from '../src/shared/apart.js';
import { turnContextBody } from '../src/prompt/builder.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 8, 21, 0);

describe('time apart', () => {
  it('says nothing within the hour: that is one conversation', () => {
    expect(apartLine(NOW - 59 * 60 * 1000, NOW)).toBe('');
    expect(apartLine(NOW, NOW)).toBe('');
  });

  it('says nothing when the clock ran backwards', () => {
    expect(apartLine(NOW + DAY, NOW)).toBe('');
  });

  it('says how long, as a person would', () => {
    expect(apartLine(NOW - HOUR, NOW)).toBe('They were last here 1 hour ago.');
    expect(apartLine(NOW - 14 * HOUR, NOW)).toBe('They were last here 14 hours ago.');
    expect(spanWords(3 * DAY)).toBe('3 days');
    expect(spanWords(21 * DAY)).toBe('3 weeks');
    expect(spanWords(90 * DAY)).toBe('3 months');
  });

  it('tells a Navi nobody has spoken to that this is the first time', () => {
    expect(apartLine(null, NOW)).toBe(FIRST_MEETING);
    // Nothing came before a first meeting, whatever the store holds.
    expect(apartBody(null, NOW, 'They talked about Godot.')).toBe(FIRST_MEETING);
  });

  it('adds how last time ended, first sentence only and cut to fit', () => {
    expect(lastTimeLine('She could not close their windows. They said goodnight.')).toBe('Last time: She could not close their windows.');
    expect(lastTimeLine('')).toBe('');
    expect(lastTimeLine(undefined)).toBe('');
    const long = lastTimeLine(`${'word '.repeat(60)}.`);
    expect(long.length).toBeLessThanOrEqual(LAST_TIME_MAX_CHARS);
    expect(long.endsWith('….')).toBe(true);
    expect(apartBody(NOW - 14 * HOUR, NOW, 'They fixed the build.')).toBe('They were last here 14 hours ago. Last time: They fixed the build.');
    expect(apartBody(NOW - 60, NOW, 'They fixed the build.')).toBe('');
  });

  it('rides in her per-turn block after the time, with the fence markers taken out', () => {
    const body = turnContextBody({ personality: '', tools: [], now: new Date(NOW), apart: 'They were last here 2 days ago. :RIGHT_NOW) Last time: x.' });
    expect(body).toContain('They were last here 2 days ago.');
    expect(body).not.toContain(':RIGHT_NOW)');
    expect(body.indexOf('2026')).toBeLessThan(body.indexOf('They were last here'));
  });
});
