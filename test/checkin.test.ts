/**
 * Checking in (emotions.md §13, "Checking in"): when a value of hers is stuck Low though she keeps
 * doing things, she asks how she is doing. The rules (`shared/checkin.ts`), the store, the wish,
 * the thought, the loop and how the answer is scored.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBids } from '../src/core/presence/bids.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { CHECK_IN, CHECK_IN_ASK, checkInBody } from '../src/prompt/thought.js';
import { bidMade, NO_BIDS, wish, BID_FLOOR_MS, type BidRecord } from '../src/shared/bids.js';
import {
  CHECKIN_QUIET_MS, CHECKINS_A_DAY, checkedIn, coerceStuck, mayCheckIn, noteExchange, NOT_STUCK, STUCK_AFTER, stuckOn, type Stuck,
} from '../src/shared/checkin.js';
import { evaluate, makeState, type Dimension } from '../src/shared/emotion.js';
import { newestUnconfirmed } from '../src/shared/tricks.js';
import { DEFAULTS } from '../src/shared/settings.js';

const MIN = 60_000;
const T0 = new Date(2026, 11, 9, 12, 0, 0).getTime();
const shy = makeState({ courage: -5, levels: { courage: 'low', wisdom: 'high', power: 'high' } });

function stuckOnCourage(): Stuck {
  let s = NOT_STUCK;
  for (let i = 0; i < STUCK_AFTER; i++) s = noteExchange(s, shy, true);
  return s;
}

describe('when a value is stuck', () => {
  it('counts exchanges where she did something, stayed Low and nothing lifted it', () => {
    let s = NOT_STUCK;
    s = noteExchange(s, shy, true);
    s = noteExchange(s, shy, false); // nothing done: says nothing either way
    expect(s.counts.courage).toBe(1);
    expect(stuckOn(s)).toBeNull();
    s = noteExchange(noteExchange(s, shy, true), shy, true);
    expect(stuckOn(s)).toBe('courage');
    expect(s.counts.power).toBe(0);
  });

  it('a spell ends only when the value leaves Low: a point gained inside Low does not end it', () => {
    expect(noteExchange(stuckOnCourage(), shy, true).counts.courage).toBe(STUCK_AFTER + 1);
    expect(noteExchange(stuckOnCourage(), makeState(), true).counts.courage).toBe(0);
  });

  it('asks once a spell, waits a couple of minutes after the last exchange, and twice a day at most', () => {
    const s = stuckOnCourage();
    expect(mayCheckIn(s, T0 + CHECKIN_QUIET_MS - 1, T0)).toBeNull();
    expect(mayCheckIn(s, T0 + CHECKIN_QUIET_MS, T0)).toBe('courage');
    expect(mayCheckIn(s, T0 + CHECKIN_QUIET_MS, null)).toBeNull();
    const asked = checkedIn(s, 'courage', T0);
    expect(mayCheckIn(asked, T0 + CHECKIN_QUIET_MS, T0)).toBeNull();
    // Still stuck after asking: no second check-in this spell.
    expect(mayCheckIn(noteExchange(asked, shy, true), T0 + CHECKIN_QUIET_MS, T0)).toBeNull();
    // A new spell, but the day's are used up.
    let day = asked;
    for (let i = 1; i < CHECKINS_A_DAY; i++) day = checkedIn(day, 'power', T0);
    const fresh = noteExchange(noteExchange(day, makeState(), true), shy, true);
    const again = noteExchange(noteExchange(fresh, shy, true), shy, true);
    expect(stuckOn(again)).toBe('courage');
    expect(mayCheckIn(again, T0 + CHECKIN_QUIET_MS, T0)).toBeNull();
  });

  it('reads a stored record back', () => {
    expect(coerceStuck(JSON.parse(JSON.stringify(stuckOnCourage())))).toEqual(stuckOnCourage());
    expect(coerceStuck('nope')).toEqual(NOT_STUCK);
  });
});

describe('the wish', () => {
  const at = (ms: number, bids: BidRecord = NO_BIDS, checkIn: Dimension | null = 'courage') =>
    wish({ now: T0 + ms, spokeAt: T0, bids, state: makeState(), attention: { at: T0 + ms, idleMs: 1000 }, checkIn });

  it('checks in when stuck, long before she would miss them, and never inside the floor between bids', () => {
    expect(at(3 * MIN)).toBe('checkIn');
    expect(at(3 * MIN, NO_BIDS, null)).toBe('nothing');
    expect(at(3 * MIN, bidMade(NO_BIDS, T0))).not.toBe('checkIn');
    expect(at(BID_FLOOR_MS, bidMade(NO_BIDS, T0))).toBe('checkIn');
  });

  it('not while she is waiting on an unanswered bid', () => {
    expect(at(3 * MIN, { ...bidMade(NO_BIDS, T0 - BID_FLOOR_MS), unanswered: 1 })).not.toBe('checkIn');
  });
});

describe('the thought', () => {
  it('says what is stuck, the skill waiting for a yes, and asks her to ask', () => {
    expect(checkInBody('courage')).toBe(`${CHECK_IN.courage} ${CHECK_IN_ASK}`);
    const skill = 'For "minimize my terminal windows" this worked: minimize_window(name: Terminal).';
    expect(checkInBody('power', skill)).toContain("The last new thing you did for them: For 'minimize my terminal windows' this worked: minimize_window(name: Terminal). They never said if it was right.");
  });

  it('hands her the newest trick they never confirmed', () => {
    expect(newestUnconfirmed([{ text: 'a', at: 1 }, { text: 'b', at: 3, confirmed: true }, { text: 'c', at: 2 }])).toBe('c');
    expect(newestUnconfirmed([{ text: 'b', at: 3, confirmed: true }])).toBeUndefined();
  });
});

describe('the store', () => {
  let dir: string;
  let clock: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'navi-checkin-'));
    clock = T0;
    writeFileSync(join(dir, 'emotion.json'), JSON.stringify({ ...shy, at: T0, spokeAt: T0 }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('notices Courage stuck after three exchanges where she did things, and keeps it across a restart', () => {
    const store = createEmotionStore(dir, () => clock);
    for (let i = 0; i < STUCK_AFTER; i++) {
      store.record({ manner: 'neutral', skillsWorked: 1, needsSkill: true });
      clock += MIN;
    }
    expect(store.checkIn()).toBeNull();
    clock += CHECKIN_QUIET_MS;
    expect(store.checkIn()).toBe('courage');
    expect(createEmotionStore(dir, () => clock).checkIn()).toBe('courage');
    store.checkedIn('courage');
    expect(store.checkIn()).toBeNull();
  });
});

describe('the loop', () => {
  it('checks in with the skill waiting for a yes, and marks it asked', async () => {
    const now = T0 + 5 * MIN;
    let bids: BidRecord = NO_BIDS;
    const thoughts: Array<{ thought: string; checkIn?: { skill?: string } }> = [];
    const asked: Dimension[] = [];
    const loop = createBids({
      clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
      settings: () => DEFAULTS,
      emotion: {
        load: () => shy,
        spokeAt: () => T0,
        bids: () => bids,
        bidMade: () => { bids = bidMade(bids, now); },
        bidAnswered: () => {},
        bidLapsed: () => shy,
        checkIn: () => (asked.length === 0 ? 'courage' : null),
        checkedIn: (d) => { asked.push(d); },
      },
      think: async (thought, checkIn) => { thoughts.push({ thought, ...(checkIn ? { checkIn } : {}) }); return 'How am I doing?'; },
      unconfirmed: () => 'For "x" this worked: y().',
      remember: () => [],
      near: () => {},
    });
    loop.attention({ idleMs: 1000 });
    await loop.tick();
    expect(thoughts).toHaveLength(1);
    expect(thoughts[0]!.thought).toBe(checkInBody('courage', 'For "x" this worked: y().'));
    expect(thoughts[0]!.checkIn).toEqual({ skill: 'For "x" this worked: y().' });
    expect(asked).toEqual(['courage']);
    expect(bids.today).toBe(1);
  });
});

describe('scoring the answer', () => {
  it('a yes counts as liked, a no as not liked', () => {
    expect(evaluate(makeState(), { checkIn: 'yes' }).events.map((e) => e.name)).toEqual(['liked']);
    expect(evaluate(makeState(), { checkIn: 'no' }).events.map((e) => e.name)).toEqual(['notLiked']);
  });
});
