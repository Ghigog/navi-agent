/**
 * Her restless clocks ("Navi's fatigue and play", Boredom): the rules (`shared/restless.ts`), what
 * the emotion store feeds them and keeps, and the loop that runs them only while they are at the
 * Mac (`core/presence/bids.ts`). Every clock is injected.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBids } from '../src/core/presence/bids.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { NO_BIDS } from '../src/shared/bids.js';
import { makeState } from '../src/shared/emotion.js';
import {
  atTheMac, BOND_MOVES_AT, coerceRestless, DAY_AT_MAC, describeRestless, freshen, loveMoved, MAX_PRESENT_STEP_MS, NOT_RESTLESS,
  RESTLESS_AFTER, restlessAbout, SKILL_NEW_AFTER_MS, skillsWorked, type Restless,
} from '../src/shared/restless.js';
import { DEFAULTS } from '../src/shared/settings.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = new Date(2026, 11, 12, 12, 0, 0).getTime();

/** At the Mac for `ms`, a minute at a time, as the loop reports it. */
const sit = (r: Restless, ms: number): Restless => {
  let next = r;
  for (let left = ms; left > 0; left -= MIN) next = atTheMac(next, Math.min(MIN, left));
  return next;
};

describe('the clocks', () => {
  it('run only for time reported at the Mac, a capped step at a time', () => {
    expect(atTheMac(NOT_RESTLESS, MIN).stale.power).toBe(MIN);
    // A laptop lid closed for a week is not a week at the Mac.
    expect(atTheMac(NOT_RESTLESS, 7 * 24 * HOUR).stale.wisdom).toBe(MAX_PRESENT_STEP_MS);
    expect(atTheMac(NOT_RESTLESS, -5)).toBe(NOT_RESTLESS);
  });

  it('makes her restless about each part at its own line, stalest first', () => {
    expect(restlessAbout(sit(NOT_RESTLESS, DAY_AT_MAC - MIN))).toEqual([]);
    expect(restlessAbout(sit(NOT_RESTLESS, DAY_AT_MAC))).toEqual(['wisdom']);
    expect(restlessAbout(sit(NOT_RESTLESS, 2 * DAY_AT_MAC))).toEqual(['wisdom', 'courage']);
    expect(restlessAbout(sit(NOT_RESTLESS, 5 * DAY_AT_MAC))).toEqual(['wisdom', 'courage', 'power', 'bond']);
  });

  it('starts one part again when something new happens there, and only that part', () => {
    const r = freshen(sit(NOT_RESTLESS, 2 * DAY_AT_MAC), 'wisdom', 'found something', T0);
    expect(r.stale.wisdom).toBe(0);
    expect(r.freshAt.wisdom).toBe(T0);
    expect(restlessAbout(r)).toEqual(['courage']);
  });
});

describe('Power: a new skill, not the same one again', () => {
  it('resets on a skill she has not used, and not on opening apps again however often', () => {
    let r = sit(NOT_RESTLESS, HOUR);
    const first = skillsWorked(r, ['open_app'], T0);
    expect(first.fresh).toEqual(['open_app']);
    r = sit(first.restless, 3 * DAY_AT_MAC);
    for (let i = 1; i <= 20; i++) {
      const again = skillsWorked(r, ['open_app', 'open_app'], T0 + i * HOUR);
      expect(again.fresh).toEqual([]);
      r = again.restless;
    }
    expect(restlessAbout(r)).toContain('power');
    const other = skillsWorked(r, ['minimize_window'], T0 + 21 * HOUR);
    expect(other.fresh).toEqual(['minimize_window']);
    expect(other.restless.stale.power).toBe(0);
  });

  it('counts a skill as new again after a week without it working', () => {
    const r = skillsWorked(NOT_RESTLESS, ['act_on_ui'], T0).restless;
    expect(skillsWorked(r, ['act_on_ui'], T0 + SKILL_NEW_AFTER_MS - 1).fresh).toEqual([]);
    expect(skillsWorked(r, ['act_on_ui'], T0 + SKILL_NEW_AFTER_MS).fresh).toEqual(['act_on_ui']);
  });

  it('never counts memory or notes as a skill', () => {
    expect(skillsWorked(NOT_RESTLESS, ['recall', 'save_memory', 'save_note'], T0).fresh).toEqual([]);
  });
});

describe('the relationship: the meter moving, not settling', () => {
  it('resets once what happened has moved the meter far enough, either way', () => {
    let r = sit(NOT_RESTLESS, HOUR);
    for (let i = 0; i < 4; i++) {
      const kind = loveMoved(r, 4, T0);
      expect(kind.fresh).toBe(false);
      r = kind.restless;
    }
    const enough = loveMoved(r, BOND_MOVES_AT - 16, T0);
    expect(enough.fresh).toBe(true);
    expect(enough.restless.stale.bond).toBe(0);
    expect(enough.restless.love).toBe(0);
    expect(loveMoved(enough.restless, -BOND_MOVES_AT, T0).fresh).toBe(true);
    // Up and down that cancel out is a meter that has not moved.
    expect(loveMoved(loveMoved(enough.restless, 15, T0).restless, -15, T0).restless.love).toBe(0);
  });
});

describe('the record', () => {
  it('reads back what it wrote, and anything else as nothing', () => {
    const r = freshen(skillsWorked(sit(NOT_RESTLESS, 3 * HOUR), ['open_app'], T0).restless, 'courage', 'kept "likes birds"', T0);
    expect(coerceRestless(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(coerceRestless(null)).toEqual(NOT_RESTLESS);
    expect(coerceRestless({ stale: { power: 'x', wisdom: -4 }, skills: { a: 'b' } })).toEqual(NOT_RESTLESS);
  });

  it('says each clock in one line', () => {
    const lines = describeRestless(freshen(sit(NOT_RESTLESS, DAY_AT_MAC), 'power', 'new skill: open_app', T0), () => 'noon');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe(`Power: 0.0 h at the Mac with nothing new of ${RESTLESS_AFTER.power / HOUR}.0 h, 0% of the way; last new noon (new skill: open_app)`);
    expect(lines[2]).toContain('Wisdom: 8.0 h at the Mac with nothing new of 8.0 h, restless; nothing new yet');
    expect(lines[3]).toContain(`meter moved 0 of ${BOND_MOVES_AT}`);
  });
});

describe('the emotion store', () => {
  let dir: string;
  let clock: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'navi-restless-'));
    clock = T0;
    writeFileSync(join(dir, 'emotion.json'), JSON.stringify({ ...makeState({ loveScore: 300 }), at: T0, spokeAt: T0 }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const quiet = (): void => {};

  it('runs the clocks while they are there, keeps them across a restart, and wipes them on reset', () => {
    const store = createEmotionStore(dir, () => clock, quiet);
    for (let i = 0; i < 60; i++) store.atTheMac(MIN);
    expect(store.restless().lines[0]).toContain('Power: 1.0 h');
    expect(createEmotionStore(dir, () => clock, quiet).restless().lines[2]).toContain('Wisdom: 1.0 h');
    store.reset();
    expect(store.restless().lines[0]).toContain('Power: 0.0 h');
  });

  it('says in the log when a part turns restless, once', () => {
    const said: string[] = [];
    const store = createEmotionStore(dir, () => clock, (line) => said.push(line));
    for (let i = 0; i < DAY_AT_MAC / MIN + 5; i++) store.atTheMac(MIN);
    expect(said.filter((l) => l.startsWith('restless: about wisdom'))).toHaveLength(1);
    expect(store.restless().about).toEqual(['wisdom']);
  });

  it('takes new skills, web finds and the meter from a turn, and nothing from a skill that failed', () => {
    const store = createEmotionStore(dir, () => clock, quiet);
    for (let i = 0; i < 120; i++) store.atTheMac(MIN);
    store.record({ manner: 'neutral', skillsWorked: 1, skillsFailed: 1 }, { worked: ['close_window'], failed: [{ tool: 'close_window', reason: 'no' }] });
    expect(store.restless().lines[0]).toContain('Power: 2.0 h');
    store.record({ manner: 'neutral', skillsWorked: 2 }, { worked: ['open_app', 'search_web'] });
    const lines = store.restless().lines;
    expect(lines[0]).toContain('Power: 0.0 h');
    expect(lines[0]).toContain('new skill: open_app, search_web');
    expect(lines[2]).toContain('Wisdom: 0.0 h');
    expect(lines[1]).toContain('Courage: 2.0 h');
  });

  it('takes a new memory as new about them and new to know', () => {
    const store = createEmotionStore(dir, () => clock, quiet);
    for (let i = 0; i < 30; i++) store.atTheMac(MIN);
    store.newMemory('They like birdwatching.');
    const lines = store.restless().lines;
    expect(lines[1]).toContain('Courage: 0.0 h');
    expect(lines[2]).toContain('Wisdom: 0.0 h');
    expect(lines[0]).toContain('Power: 0.5 h');
  });

  it('counts touches and being ignored toward the meter moving', () => {
    const store = createEmotionStore(dir, () => clock, quiet);
    for (let i = 0; i < 30; i++) store.atTheMac(MIN);
    store.touched(5);
    expect(store.restless().lines[3]).toContain('meter moved +5');
    store.touched(BOND_MOVES_AT);
    expect(store.restless().lines[3]).toContain('Relationship: 0.0 h');
  });
});

describe('the loop', () => {
  it('runs the clocks only while they are at the Mac, paused or not', async () => {
    let now = T0;
    const steps: number[] = [];
    const loop = createBids({
      clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
      settings: () => ({ ...DEFAULTS, ambientPaused: true }),
      emotion: {
        load: () => makeState({}),
        spokeAt: () => T0,
        bids: () => NO_BIDS,
        bidMade: () => {},
        bidAnswered: () => {},
        bidLapsed: () => makeState({}),
        atTheMac: (ms) => { steps.push(ms); },
      },
      think: async () => '',
      remember: () => [],
      near: () => {},
    });
    await loop.tick();
    expect(steps).toEqual([]);
    loop.attention({ idleMs: 1000 });
    now += MIN;
    loop.attention({ idleMs: 1000 });
    await loop.tick();
    expect(steps).toEqual([MIN]);
    // Stepped away: idle past the line.
    now += MIN;
    loop.attention({ idleMs: 10 * MIN });
    await loop.tick();
    expect(steps).toEqual([MIN]);
  });
});
