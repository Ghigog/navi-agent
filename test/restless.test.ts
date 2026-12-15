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
import { NO_BIDS, wish } from '../src/shared/bids.js';
import { RESTLESS, RESTLESS_REACH, restlessBody, TALKING_TO_THEM } from '../src/prompt/thought.js';
import { makeState } from '../src/shared/emotion.js';
import {
  atTheMac, BOND_MOVES_AT, coerceRestless, describeRestless, freshen, KNOCK_BACK, KNOCK_ONCE_MS, loveMoved, MAX_PRESENT_STEP_MS, NOT_RESTLESS,
  RESTLESS_AFTER, restlessAbout, restlessBid, restlessSaid, SKILL_NEW_AFTER_MS, skillsWorked, type Restless,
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
    expect(restlessAbout(sit(NOT_RESTLESS, 30 * MIN - MIN))).toEqual([]);
    expect(restlessAbout(sit(NOT_RESTLESS, 30 * MIN))).toEqual(['wisdom']);
    expect(restlessAbout(sit(NOT_RESTLESS, HOUR))).toEqual(['wisdom', 'courage']);
    expect(restlessAbout(sit(NOT_RESTLESS, 2 * HOUR))).toEqual(['wisdom', 'courage', 'power', 'bond']);
  });

  it('fits within a sitting of an hour or two', () => {
    expect(Math.max(...Object.values(RESTLESS_AFTER))).toBeLessThanOrEqual(2 * HOUR);
  });

  it('sets one part back a third of its line when something new happens there, and only that part', () => {
    const r = freshen(sit(NOT_RESTLESS, HOUR), 'wisdom', 'found something', T0);
    expect(r.stale.wisdom).toBe(HOUR - KNOCK_BACK.wisdom);
    expect(KNOCK_BACK.wisdom).toBe(10 * MIN);
    expect(r.freshAt.wisdom).toBe(T0);
    expect(r.stale.courage).toBe(HOUR);
    expect(freshen(sit(NOT_RESTLESS, 5 * MIN), 'wisdom', 'x', T0).stale.wisdom).toBe(0);
  });

  it('takes a burst of new things as one, so a chatty sitting can still make her restless', () => {
    let r = sit(NOT_RESTLESS, HOUR);
    for (let i = 0; i < 10; i++) r = freshen(r, 'wisdom', `kept ${i}`, T0 + i * MIN);
    expect(r.stale.wisdom).toBe(HOUR - KNOCK_BACK.wisdom);
    expect(r.why.wisdom).toBe('kept 0');
    r = freshen(r, 'wisdom', 'later', T0 + KNOCK_ONCE_MS);
    expect(r.stale.wisdom).toBe(HOUR - 2 * KNOCK_BACK.wisdom);
  });

  it('clears the clock when asked to, burst or not', () => {
    const r = freshen(sit(NOT_RESTLESS, HOUR), 'wisdom', 'kept', T0);
    expect(freshen(r, 'wisdom', 'read while playing', T0 + MIN, true).stale.wisdom).toBe(0);
  });
});

describe('Power: a new skill, not the same one again', () => {
  it('resets on a skill she has not used, and not on opening apps again however often', () => {
    let r = sit(NOT_RESTLESS, HOUR);
    const first = skillsWorked(r, ['open_app'], T0);
    expect(first.fresh).toEqual(['open_app']);
    r = sit(first.restless, 2 * HOUR);
    for (let i = 1; i <= 20; i++) {
      const again = skillsWorked(r, ['open_app', 'open_app'], T0 + i * HOUR);
      expect(again.fresh).toEqual([]);
      r = again.restless;
    }
    expect(restlessAbout(r)).toContain('power');
    const other = skillsWorked(r, ['minimize_window'], T0 + 21 * HOUR);
    expect(other.fresh).toEqual(['minimize_window']);
    expect(other.restless.stale.power).toBe(r.stale.power - KNOCK_BACK.power);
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
  it('sets back once what happened has moved the meter far enough, either way', () => {
    let r = sit(NOT_RESTLESS, HOUR);
    for (let i = 0; i < 4; i++) {
      const kind = loveMoved(r, 4, T0);
      expect(kind.fresh).toBe(false);
      r = kind.restless;
    }
    const enough = loveMoved(r, BOND_MOVES_AT - 16, T0);
    expect(enough.fresh).toBe(true);
    expect(enough.restless.stale.bond).toBe(HOUR - KNOCK_BACK.bond);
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
    const lines = describeRestless(freshen(sit(NOT_RESTLESS, HOUR), 'power', 'new skill: open_app', T0), () => 'noon');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('Power: 30 min at the Mac with nothing new of 90 min, 33% of the way; last new noon (new skill: open_app)');
    expect(lines[2]).toContain('Wisdom: 60 min at the Mac with nothing new of 30 min, restless; nothing new yet');
    expect(describeRestless(sit(NOT_RESTLESS, 3 * HOUR))[3]).toContain('Relationship: 3.0 h at the Mac with nothing new of 2.0 h, restless');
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
    expect(store.restless().lines[0]).toContain('Power: 60 min');
    expect(createEmotionStore(dir, () => clock, quiet).restless().lines[2]).toContain('Wisdom: 60 min');
    store.reset();
    expect(store.restless().lines[0]).toContain('Power: 0 min');
  });

  it('says in the log when a part turns restless, once', () => {
    const said: string[] = [];
    const store = createEmotionStore(dir, () => clock, (line) => said.push(line));
    for (let i = 0; i < RESTLESS_AFTER.wisdom / MIN + 5; i++) store.atTheMac(MIN);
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
    expect(lines[0]).toContain('Power: 90 min');
    expect(lines[0]).toContain('new skill: open_app, search_web');
    expect(lines[2]).toContain('Wisdom: 110 min');
    expect(lines[1]).toContain('Courage: 2.0 h');
  });

  it('takes a new memory as new about them and new to know', () => {
    const store = createEmotionStore(dir, () => clock, quiet);
    for (let i = 0; i < 30; i++) store.atTheMac(MIN);
    store.newMemory('They like birdwatching.');
    const lines = store.restless().lines;
    expect(lines[1]).toContain('Courage: 10 min');
    expect(lines[2]).toContain('Wisdom: 20 min');
    expect(lines[0]).toContain('Power: 30 min');
  });

  it('clears Wisdom for what she read while playing, and leaves Courage', () => {
    const said: string[] = [];
    const store = createEmotionStore(dir, () => clock, (line) => said.push(line));
    for (let i = 0; i < 30; i++) store.atTheMac(MIN);
    store.newMemory('You read on Wikipedia that owls can turn their heads 270 degrees.');
    const lines = store.restless().lines;
    expect(lines[2]).toContain('Wisdom: 0 min');
    expect(lines[1]).toContain('Courage: 30 min');
    expect(said.some((l) => l.startsWith('restless: new for wisdom') && l.endsWith('-> wisdom 0 min'))).toBe(true);
  });

  it('counts touches and being ignored toward the meter moving', () => {
    const store = createEmotionStore(dir, () => clock, quiet);
    for (let i = 0; i < 30; i++) store.atTheMac(MIN);
    store.touched(5);
    expect(store.restless().lines[3]).toContain('meter moved +5');
    store.touched(BOND_MOVES_AT);
    expect(store.restless().lines[3]).toContain('Relationship: 0 min');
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

describe('speaking first about it', () => {
  const stale = (ms: number): Restless => sit(NOT_RESTLESS, ms);

  it('offers the stalest part, once a day each, and two in all', () => {
    let r = stale(2 * HOUR);
    expect(restlessBid(r, T0)).toBe('wisdom');
    r = restlessSaid(r, 'wisdom', T0);
    expect(restlessBid(r, T0)).toBe('courage');
    r = restlessSaid(r, 'courage', T0);
    expect(restlessBid(r, T0 + HOUR)).toBeNull();
    // A new day: the stalest again.
    expect(restlessBid(r, T0 + 24 * HOUR)).toBe('wisdom');
    expect(restlessBid(stale(20 * MIN), T0)).toBeNull();
    expect(coerceRestless(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });

  it('is told one line for the part, with what she sees and remembers, and talks to them', () => {
    expect(restlessBody('power')).toBe(`${RESTLESS.power} ${RESTLESS_REACH.power} ${TALKING_TO_THEM}`);
    const body = restlessBody('courage', { app: 'Safari', title: 'Birds of Spain', remembered: ['They like birdwatching.'] });
    expect(body).toBe(`They are in Safari, window "Birds of Spain". You remember: They like birdwatching. ${RESTLESS.courage} ${RESTLESS_REACH.courage} ${TALKING_TO_THEM}`);
    expect(Object.values(RESTLESS)).toEqual([
      'Your actions are starting to feel too repetitive.',
      'What you know about them is starting to feel too familiar.',
      'Your knowledge is starting to feel too stagnant.',
      'Your relationship with them is starting to feel monotonous.',
    ]);
  });

  it('waits until they are quiet and the floor between bids has passed, after check-ins and noticing', () => {
    const base = { spokeAt: T0, bids: NO_BIDS, state: makeState({}), attention: { at: T0 + 10 * MIN, idleMs: 1000 } };
    expect(wish({ ...base, now: T0 + 10 * MIN, restless: true })).toBe('restless');
    expect(wish({ ...base, now: T0 + MIN, attention: { at: T0 + MIN, idleMs: 1000 }, restless: true })).not.toBe('restless');
    expect(wish({ ...base, now: T0 + 10 * MIN, restless: true, checkIn: 'courage' })).toBe('checkIn');
    expect(wish({ ...base, now: T0 + 10 * MIN, restless: true, notice: true })).toBe('notice');
    expect(wish({ ...base, now: T0 + 10 * MIN, attention: null, restless: true })).toBe('nothing');
  });

  function loop(opts: { tired?: boolean } = {}) {
    let now = T0 + 10 * MIN;
    const thoughts: string[] = [];
    const said: string[] = [];
    let part: 'wisdom' | null = 'wisdom';
    const l = createBids({
      clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
      settings: () => DEFAULTS,
      emotion: {
        load: () => makeState({}),
        spokeAt: () => T0,
        bids: () => NO_BIDS,
        bidMade: () => {},
        bidAnswered: () => {},
        bidLapsed: () => makeState({}),
        restlessBid: () => part,
        restlessSaid: (p) => { said.push(p); part = null; },
      },
      tired: () => opts.tired === true,
      think: async (thought) => { thoughts.push(thought); return 'Can we try something new?'; },
      remember: () => [],
      near: () => {},
    });
    l.attention({ idleMs: 1000, app: 'Safari' });
    return { l, thoughts, said, later: (ms: number) => { now += ms; } };
  }

  it('says it in her own turn and counts it said', async () => {
    const t = loop();
    await t.l.tick();
    await t.l.tick();
    expect(t.thoughts).toEqual([`They are in Safari. ${RESTLESS.wisdom} ${RESTLESS_REACH.wisdom} ${TALKING_TO_THEM}`]);
    expect(t.said).toEqual(['wisdom']);
  });

  it('keeps it to herself while tired', async () => {
    const t = loop({ tired: true });
    await t.l.tick();
    await t.l.tick();
    expect(t.thoughts.some((x) => x.includes(RESTLESS.wisdom))).toBe(false);
    expect(t.said).toEqual([]);
  });
});
