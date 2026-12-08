/**
 * The Love Meter while she is alone (`shared/longing.ts`, emotions.md §5.1), and the store that
 * applies it. The clock is passed in everywhere, so nothing here waits.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Provider } from '../src/agent/client.js';
import { wasAnnounced } from '../src/agent/sentiment.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { ANNOUNCED_LINE, apartBody, UNANNOUNCED_LINE } from '../src/shared/apart.js';
import { makeState } from '../src/shared/emotion.js';
import { DEFAULT_USUAL_MS, felt, isLongGap, learnUsual, mobility, moodFactor, ordinaryMs, reunite, USUAL_MAX_MS, USUAL_MIN_MS } from '../src/shared/longing.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = 1_800_000_000_000;

describe('felt: the meter after time alone', () => {
  it('does not move within the hour, or from indifference', () => {
    expect(felt({ love: 500, elapsedMs: 59 * 60 * 1000 })).toBe(500);
    expect(felt({ love: 0, elapsedMs: 30 * DAY })).toBe(0);
  });

  it('barely moves overnight', () => {
    expect(500 - felt({ love: 500, elapsedMs: 12 * HOUR })).toBeLessThan(5);
  });

  it('swings in the middle: fondness sours, comes back, and ends near nothing', () => {
    const at = (days: number): number => felt({ love: 500, elapsedMs: days * DAY });
    expect(at(3)).toBeLessThan(450);
    // Into resentment, back over the line as she forgives, and then indifference.
    expect(at(14)).toBeLessThan(-100);
    expect(at(21)).toBeGreaterThan(0);
    expect(Math.abs(at(90))).toBeLessThan(30);
  });

  it('is stiff near the extremes: a deep bond does not cross over in a month', () => {
    expect(mobility(0)).toBe(1);
    expect(mobility(900)).toBeLessThan(0.05);
    expect(mobility(1000)).toBe(0);
    expect(felt({ love: 900, elapsedMs: 7 * DAY })).toBeGreaterThan(880);
    expect(felt({ love: 900, elapsedMs: 30 * DAY })).toBeGreaterThan(700);
    expect(felt({ love: 1000, elapsedMs: 90 * DAY })).toBe(1000);
  });

  it('lets a grudge fade to indifference and never past it', () => {
    for (const days of [3, 7, 14, 30, 90]) {
      const now = felt({ love: -500, elapsedMs: days * DAY });
      expect(now).toBeLessThanOrEqual(0);
      expect(now).toBeGreaterThan(-500);
    }
  });

  it('falls faster when she was left feeling bad, and fastest with something unsaid', () => {
    const week = (mood: number): number => felt({ love: 700, elapsedMs: 5 * DAY, mood });
    expect(moodFactor('happiness')).toBe(1);
    expect(moodFactor('fear')).toBeGreaterThan(moodFactor('boredom'));
    expect(moodFactor('fear', true)).toBeGreaterThan(moodFactor('fear'));
    expect(week(moodFactor('fear'))).toBeLessThan(week(moodFactor('happiness')));
    expect(week(moodFactor('fear', true))).toBeLessThan(week(moodFactor('fear')));
  });

  it('counts silence past what she is used to for more', () => {
    const used = felt({ love: 500, elapsedMs: 3 * DAY, usualMs: 3 * DAY });
    const unused = felt({ love: 500, elapsedMs: 3 * DAY, usualMs: 12 * HOUR });
    expect(unused).toBeLessThan(used);
  });

  it('stops after ninety days, and gives the same answer every time', () => {
    expect(felt({ love: 800, elapsedMs: 400 * DAY })).toBe(felt({ love: 800, elapsedMs: 90 * DAY }));
    expect(felt({ love: 300, elapsedMs: 9 * DAY, mood: 2 })).toBe(felt({ love: 300, elapsedMs: 9 * DAY, mood: 2 }));
  });
});

describe('reunite: what stays when they come back', () => {
  it('springs back whole after an ordinary gap', () => {
    expect(ordinaryMs(DEFAULT_USUAL_MS)).toBe(36 * HOUR);
    expect(reunite({ love: 500, elapsedMs: 30 * HOUR })).toBe(500);
    expect(isLongGap(30 * HOUR)).toBe(false);
    expect(isLongGap(3 * DAY)).toBe(true);
    // Someone who comes weekly is not gone after five days.
    expect(isLongGap(5 * DAY, 6 * DAY)).toBe(false);
  });

  it('keeps what a long, unexplained gap did', () => {
    const gone = { love: 500, elapsedMs: 7 * DAY };
    expect(reunite(gone)).toBe(felt(gone));
    expect(reunite(gone)).toBeLessThan(300);
  });

  it('forgives most of it when they had said they would be away', () => {
    const gone = { love: 500, elapsedMs: 7 * DAY };
    const told = reunite({ ...gone, announced: true });
    expect(told).toBeGreaterThan(reunite(gone));
    expect(told).toBe(Math.round(500 + 0.25 * (felt(gone) - 500)));
  });

  it('learns their rhythm slowly, within bounds', () => {
    expect(learnUsual(DAY, 30 * 60 * 1000)).toBe(DAY);
    expect(learnUsual(DAY, 3 * DAY)).toBeGreaterThan(DAY);
    expect(learnUsual(DAY, 3 * DAY)).toBeLessThan(3 * DAY);
    expect(learnUsual(USUAL_MAX_MS, 400 * DAY)).toBe(USUAL_MAX_MS);
    expect(learnUsual(USUAL_MIN_MS, HOUR)).toBe(USUAL_MIN_MS);
  });
});

describe('the emotion store over time', () => {
  let dir: string;
  let clock: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'navi-longing-'));
    clock = T0;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A store whose saved bond is `love`, last spoken to at T0, left settled. */
  function friend(love: number, extra: Record<string, unknown> = {}) {
    writeFileSync(join(dir, 'emotion.json'), JSON.stringify({ ...makeState({ loveScore: love }), at: T0, spokeAt: T0, ...extra }));
    return createEmotionStore(dir, () => clock);
  }

  it('shows the meter falling while she is alone, without saving it', () => {
    const store = friend(500);
    expect(store.load().loveScore).toBe(500);
    clock += 7 * DAY;
    const now = store.load();
    expect(now.loveScore).toBe(felt({ love: 500, elapsedMs: 7 * DAY }));
    expect(now.relationshipLevel).not.toBe('friend');
    // Nothing settled until they speak: a fresh store reads the same.
    expect(createEmotionStore(dir, () => clock).load().loveScore).toBe(now.loveScore);
  });

  it('springs back on an exchange after an ordinary gap', () => {
    const store = friend(500);
    clock += 20 * HOUR;
    expect(store.absence()).toEqual({ gapMs: 20 * HOUR, long: false });
    const result = store.record({ manner: 'kind' });
    expect(result.state.loveScore).toBe(502);
    expect(store.load().loveScore).toBe(502);
  });

  it('keeps the fall after a long gap, and less of it when it was announced', () => {
    const gone = felt({ love: 500, elapsedMs: 7 * DAY });

    const plain = friend(500);
    clock += 7 * DAY;
    expect(plain.absence()).toEqual({ gapMs: 7 * DAY, long: true });
    expect(plain.record({}).state.loveScore).toBe(gone);
    expect(plain.absence()).toEqual({ gapMs: 0, long: false });

    clock = T0;
    const told = friend(500);
    clock += 7 * DAY;
    expect(told.record({ announcedAbsence: true }).state.loveScore).toBe(Math.round(500 + 0.25 * (gone - 500)));
  });

  it('does not settle anything on a press of liked', () => {
    const store = friend(500);
    clock += 7 * DAY;
    const before = store.load().loveScore;
    store.record({ approved: true });
    // Still alone as far as the meter goes: the press is not them coming back to talk.
    expect(store.absence()?.long).toBe(true);
    expect(store.load().loveScore).toBe(Math.min(1000, felt({ love: 503, elapsedMs: 7 * DAY })));
    expect(before).toBe(felt({ love: 500, elapsedMs: 7 * DAY }));
  });

  it('remembers how she was left, and falls faster for it', () => {
    const calm = friend(500);
    calm.record({});
    clock += 5 * DAY;
    const afterCalm = calm.load().loveScore;

    clock = T0;
    rmSync(join(dir, 'emotion.json'));
    const hurt = friend(500);
    hurt.record({ skillsFailed: 1 }, { failed: [{ tool: 'close_window', reason: 'no access' }] });
    clock += 5 * DAY;
    expect(hurt.load().loveScore).toBeLessThan(afterCalm);
  });

  it('lets her resting mood follow the bond she feels', () => {
    const store = friend(700, { courage: 5, wisdom: 5, power: 5 });
    clock += 30 * DAY;
    // A best friend rests at +5. After a month alone she no longer feels like one.
    expect(store.load().relationshipLevel).not.toBe('best_friend');
    expect(store.load().courage).toBeLessThan(5);
  });

  it('has no absence before anyone has spoken to her', () => {
    expect(createEmotionStore(dir, () => clock).absence()).toBeNull();
  });
});

describe('the reunion read', () => {
  const provider = (answer: string | Error, seen: string[] = []): Provider => ({
    model: 'm',
    complete: async (req: { system: string; user: string }) => {
      seen.push(`${req.system}\n${req.user}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  }) as unknown as Provider;

  it('asks with the gap and what she remembers', async () => {
    const seen: string[] = [];
    const yes = await wasAnnounced({ provider: provider('Yes.', seen), model: 'm', span: '8 days', remembered: ['They said they were off to Lisbon for a week.', ''] });
    expect(yes).toBe(true);
    expect(seen[0]).toContain('8 days');
    expect(seen[0]).toContain('Lisbon');
  });

  it('is no when she remembers nothing, the read says no, or it fails', async () => {
    const seen: string[] = [];
    expect(await wasAnnounced({ provider: provider('yes', seen), model: 'm', span: '8 days', remembered: ['', ' '] })).toBe(false);
    expect(seen).toEqual([]);
    expect(await wasAnnounced({ provider: provider('no'), model: 'm', span: '8 days', remembered: ['We talked about tea.'] })).toBe(false);
    expect(await wasAnnounced({ provider: provider(new Error('down')), model: 'm', span: '8 days', remembered: ['x'] })).toBe(false);
  });

  it('is said to her on the first message back', () => {
    expect(apartBody(T0, T0 + 8 * DAY, 'They fixed the build.', true)).toBe(`They were last here 8 days ago. Last time: They fixed the build. ${ANNOUNCED_LINE}`);
    expect(apartBody(T0, T0 + 8 * DAY, '', false)).toBe(`They were last here 8 days ago. ${UNANNOUNCED_LINE}`);
    expect(apartBody(T0, T0 + 8 * HOUR, '')).toBe('They were last here 8 hours ago.');
  });
});
