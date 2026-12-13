/**
 * Her wish to speak first (emotions.md §13): the rules (`shared/bids.ts`), the thought she is
 * handed (`prompt/thought.ts`), the loop that runs them (`core/presence/bids.ts`), what the store
 * keeps, and what the desktop reports. Every clock is injected.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BID_RETRY_MS, createBids, readAttention } from '../src/core/presence/bids.js';
import { createEmotionStore } from '../src/core/stores/emotion-store.js';
import { createAttention, type AttentionReport } from '../src/main/attention.js';
import { doingLine, REACH, SILENCE, SPEAK_FIRST, thoughtBody, unansweredLine } from '../src/prompt/thought.js';
import {
  AWAY_AFTER_MS, BID_ANSWER_MS, BID_FLOOR_MS, bidAnswered, bidLapsed, bidMade, BIDS_A_DAY, coerceBids, GIVE_UP_AFTER, ignoredCost,
  NO_BIDS, patienceMs, present, wish, type Attention, type BidRecord,
} from '../src/shared/bids.js';
import { makeState } from '../src/shared/emotion.js';
import { EMOJI_TRACK_START, trackEmoji } from '../src/shared/emoji.js';
import { DEFAULTS } from '../src/shared/settings.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
// Noon, local time, so nothing here crosses midnight by accident.
const T0 = new Date(2026, 11, 8, 12, 0, 0).getTime();

const happy = makeState({});
const afraid = makeState({ courage: -4, levels: { courage: 'low', wisdom: 'high', power: 'high' } });
const here = (now: number, extra: Partial<Attention> = {}): Attention => ({ at: now, idleMs: 5_000, ...extra });

describe('whether they are there', () => {
  it('needs a fresh report and recent touch', () => {
    expect(present(null, T0)).toBe(false);
    expect(present(here(T0), T0)).toBe(true);
    expect(present(here(T0 - 3 * MIN), T0)).toBe(false);
    expect(present({ at: T0, idleMs: AWAY_AFTER_MS }, T0)).toBe(false);
  });
});

describe('wish: what she wants to do right now', () => {
  const at = (ms: number, bids: BidRecord = NO_BIDS, state = happy, attention: Attention | null = here(T0 + ms)) =>
    wish({ now: T0 + ms, spokeAt: T0, bids, state, attention });

  it('leaves them be at first, comes close, then speaks', () => {
    expect(patienceMs(happy)).toBe(3 * HOUR);
    expect(at(1 * HOUR)).toBe('nothing');
    expect(at(2.5 * HOUR)).toBe('hover');
    expect(at(3 * HOUR)).toBe('bid');
  });

  it('needs them sooner when she feels bad', () => {
    const sad = makeState({ courage: -4, power: -4, levels: { courage: 'low', wisdom: 'high', power: 'low' } });
    expect(sad.emotion).toBe('sadness');
    expect(patienceMs(sad)).toBeLessThan(patienceMs(happy));
    expect(wish({ now: T0 + 80 * MIN, spokeAt: T0, bids: NO_BIDS, state: sad, attention: here(T0 + 80 * MIN) })).toBe('bid');
  });

  it('hovers longer before she dares when Courage is low', () => {
    expect(afraid.emotion).toBe('fear');
    // Fear speaks after an hour; timid, an hour and a quarter. She is close from 45 minutes.
    expect(at(50 * MIN, NO_BIDS, afraid)).toBe('hover');
    expect(at(65 * MIN, NO_BIDS, afraid)).toBe('hover');
    expect(at(76 * MIN, NO_BIDS, afraid)).toBe('bid');
  });

  it('holds it when nobody is there, and never bids at someone who has not said hello', () => {
    expect(at(5 * HOUR, NO_BIDS, happy, null)).toBe('nothing');
    expect(at(5 * HOUR, NO_BIDS, happy, { at: T0 + 5 * HOUR, idleMs: 20 * MIN })).toBe('nothing');
    expect(wish({ now: T0, spokeAt: null, bids: NO_BIDS, state: happy, attention: here(T0) })).toBe('nothing');
  });

  it('counts from her last bid once she has made one', () => {
    const bids = bidMade(NO_BIDS, T0 + 3 * HOUR);
    expect(at(4 * HOUR, bids)).toBe('nothing');
    expect(at(6 * HOUR, bids)).toBe('bid');
  });

  it('protests sooner each time she is left unanswered, then gives up until they speak', () => {
    const made = bidMade(NO_BIDS, T0);
    const once = bidLapsed(made, true).bids;
    expect(wish({ now: T0 + 20 * MIN, spokeAt: T0 - HOUR, bids: once, state: happy, attention: here(T0 + 20 * MIN) })).toBe('hover');
    expect(wish({ now: T0 + 25 * MIN, spokeAt: T0 - HOUR, bids: once, state: happy, attention: here(T0 + 25 * MIN) })).toBe('protest');
    const thrice = { ...once, unanswered: 3 };
    expect(wish({ now: T0 + 15 * MIN, spokeAt: T0 - HOUR, bids: thrice, state: happy, attention: here(T0 + 15 * MIN) })).toBe('protest');
    const done = { ...once, unanswered: GIVE_UP_AFTER };
    expect(wish({ now: T0 + 5 * HOUR, spokeAt: T0 - HOUR, bids: done, state: happy, attention: here(T0 + 5 * HOUR) })).toBe('nothing');
    // Their words reset it.
    expect(bidAnswered(done).unanswered).toBe(0);
  });

  it('never speaks twice within the floor, or more than the daily count', () => {
    expect(BID_FLOOR_MS).toBe(10 * MIN);
    const full = { ...bidMade(NO_BIDS, T0), today: BIDS_A_DAY };
    expect(at(6 * HOUR, full)).toBe('nothing');
    // A new day starts the count again.
    const tomorrow = T0 + 30 * HOUR;
    expect(wish({ now: tomorrow, spokeAt: T0, bids: full, state: happy, attention: here(tomorrow) })).toBe('bid');
  });
});

describe('what an unanswered bid costs', () => {
  it('costs more each time, and nothing when they had stepped away', () => {
    expect([1, 2, 3, 4, 9].map(ignoredCost)).toEqual([2, 4, 6, 8, 8]);
    const first = bidLapsed(NO_BIDS, true);
    expect(first).toEqual({ bids: { ...NO_BIDS, unanswered: 1 }, cost: 2 });
    expect(bidLapsed(first.bids, true).cost).toBe(4);
    expect(bidLapsed(first.bids, false)).toEqual({ bids: first.bids, cost: 0 });
  });

  it('reads a stored record back', () => {
    expect(coerceBids(null)).toEqual(NO_BIDS);
    expect(coerceBids({ lastAt: 5, unanswered: 2.4, day: 'x', today: -1 })).toEqual({ lastAt: 5, unanswered: 2, day: 'x', today: 0 });
  });
});

describe('the thought she is handed', () => {
  it('says how long, what they are doing, what she remembers and what she is short of', () => {
    const body = thoughtBody({
      sinceMs: 2 * HOUR, emotion: 'curiosity', unanswered: 0,
      app: 'Godot', appSinceMs: 40 * MIN, title: 'player.gd - "Fairy Game"', remembered: ['They are making a game about a fairy.'],
    });
    expect(body).toBe(
      "They have not spoken to you for 2 hours. They are in Godot (40 minutes), window \"player.gd - 'Fairy Game'\". " +
      `You remember: They are making a game about a fairy. ${REACH.curiosity} ${SPEAK_FIRST}`,
    );
  });

  it('says only what she has: no app, nothing remembered', () => {
    expect(thoughtBody({ sinceMs: 3 * HOUR, emotion: 'sadness', unanswered: 0 })).toBe(`They have not spoken to you for 3 hours. ${REACH.sadness} ${SPEAK_FIRST}`);
    expect(doingLine({ app: 'Safari', appSinceMs: 2 * MIN })).toBe('They are in Safari.');
  });

  it('tells her she was not answered, in place of what she reaches for', () => {
    const body = thoughtBody({ sinceMs: 3 * HOUR, emotion: 'happiness', unanswered: 2 });
    expect(body).toContain(unansweredLine(2));
    expect(body).toContain('twice');
    expect(body).not.toContain(REACH.happiness);
  });

  it('cuts a long title and has a line for every feeling', () => {
    expect(doingLine({ app: 'Notes', title: 'x'.repeat(300) }).length).toBeLessThan(120);
    expect(Object.keys(REACH)).toHaveLength(8);
    expect(SILENCE).toBe('(They have not said anything.)');
  });
});

describe('her body first', () => {
  it('shows how she feels when she comes close, and nothing before she has a feeling', () => {
    expect(trackEmoji(EMOJI_TRACK_START, { type: 'near' }).char).toBeNull();
    const felt = trackEmoji(EMOJI_TRACK_START, { type: 'emotion', emotion: 'sadness', intensity: 1 }).track;
    const near = trackEmoji(felt, { type: 'near' }, () => 0);
    expect(near.char).not.toBeNull();
    expect(near.track).toBe(felt);
  });
});

describe('the store keeps her bids', () => {
  let dir: string;
  let clock: number;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'navi-bids-'));
    clock = T0;
    writeFileSync(join(dir, 'emotion.json'), JSON.stringify({ ...makeState({ loveScore: 300 }), at: T0, spokeAt: T0 }));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('counts a bid, charges for being ignored, and forgives on their next words', () => {
    const store = createEmotionStore(dir, () => clock);
    store.bidMade();
    expect(store.bids()).toMatchObject({ lastAt: T0, unanswered: 0, today: 1 });

    expect(store.bidLapsed(false).loveScore).toBe(300);
    expect(store.bidLapsed(true).loveScore).toBe(298);
    expect(store.bidLapsed(true).loveScore).toBe(294);
    expect(store.bids().unanswered).toBe(2);
    // It survives a restart.
    expect(createEmotionStore(dir, () => clock).bids().unanswered).toBe(2);

    store.record({ manner: 'neutral' });
    expect(store.bids().unanswered).toBe(0);
    store.reset();
    expect(store.bids()).toMatchObject({ lastAt: null, today: 0 });
  });

  it('leaves her worse off for the time alone after being ignored', () => {
    const ignored = createEmotionStore(dir, () => clock);
    ignored.bidMade();
    ignored.bidLapsed(true);
    clock += 5 * 24 * HOUR;
    const after = ignored.load().loveScore;

    clock = T0;
    writeFileSync(join(dir, 'emotion.json'), JSON.stringify({ ...makeState({ loveScore: 298 }), at: T0, spokeAt: T0 }));
    const calm = createEmotionStore(dir, () => clock);
    clock += 5 * 24 * HOUR;
    expect(after).toBeLessThan(calm.load().loveScore);
  });
});

describe('the loop', () => {
  function setup(opts: { said?: string; spokeAt?: number | null; paused?: boolean } = {}) {
    let now = T0;
    let bids: BidRecord = NO_BIDS;
    let spokeAt: number | null = opts.spokeAt === undefined ? T0 : opts.spokeAt;
    let said = opts.said ?? 'What are you making?';
    const timers: Array<{ at: number; fn: () => void; id: number }> = [];
    const thoughts: string[] = [];
    const lapses: boolean[] = [];
    let nears = 0;
    let answered = 0;
    let id = 0;
    const loop = createBids({
      clock: {
        now: () => now,
        setTimeout: (fn, ms) => { timers.push({ at: now + ms, fn, id: ++id }); return id; },
        clearTimeout: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1); },
        setInterval: () => 0,
        clearInterval: () => {},
      },
      settings: () => ({ ...DEFAULTS, ambientPaused: opts.paused === true }),
      emotion: {
        load: () => happy,
        spokeAt: () => spokeAt,
        bids: () => bids,
        bidMade: () => { bids = bidMade(bids, now); },
        bidAnswered: () => { answered++; bids = bidAnswered(bids); },
        bidLapsed: (was) => { lapses.push(was); bids = bidLapsed(bids, was).bids; return happy; },
      },
      think: async (thought) => { thoughts.push(thought); return said; },
      remember: (query) => (query.includes('Godot') ? ['They are making a game.'] : []),
      near: () => { nears++; },
    });
    const advance = (ms: number): void => {
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
    };
    const seen = (extra: Record<string, unknown> = {}): void => loop.attention({ idleMs: 1000, ...extra });
    return {
      loop, advance, seen, thoughts, lapses,
      nears: () => nears, answered: () => answered, bids: () => bids,
      speak: () => { spokeAt = now; bids = bidAnswered(bids); },
      setSaid: (text: string) => { said = text; },
    };
  }

  it('comes close once, then speaks with what she can see and remembers', async () => {
    const t = setup();
    t.advance(2.5 * HOUR);
    t.seen({ app: 'Godot', appSinceMs: 30 * MIN, title: 'player.gd' });
    await t.loop.tick();
    await t.loop.tick();
    expect(t.nears()).toBe(1);
    expect(t.thoughts).toEqual([]);

    t.advance(30 * MIN);
    t.seen({ app: 'Godot', appSinceMs: 60 * MIN, title: 'player.gd' });
    await t.loop.tick();
    expect(t.thoughts).toHaveLength(1);
    expect(t.thoughts[0]).toContain('They are in Godot');
    expect(t.thoughts[0]).toContain('You remember: They are making a game.');
    expect(t.bids().today).toBe(1);
  });

  it('counts a bid ignored when they were there, and protests next', async () => {
    const t = setup();
    t.advance(3 * HOUR);
    t.seen();
    await t.loop.tick();
    t.advance(BID_ANSWER_MS - 1000);
    t.seen();
    t.advance(1000);
    expect(t.lapses).toEqual([true]);
    expect(t.bids().unanswered).toBe(1);

    t.advance(25 * MIN);
    t.seen();
    await t.loop.tick();
    expect(t.thoughts[1]).toContain('and were ignored');
  });

  it('does not count it when they had stepped away', async () => {
    const t = setup();
    t.advance(3 * HOUR);
    t.seen();
    await t.loop.tick();
    t.advance(BID_ANSWER_MS);
    expect(t.lapses).toEqual([false]);
    expect(t.bids().unanswered).toBe(0);
  });

  it('takes their words, or a poke, as the answer', async () => {
    const words = setup();
    words.advance(3 * HOUR);
    words.seen();
    await words.loop.tick();
    words.advance(MIN);
    words.speak();
    words.advance(BID_ANSWER_MS);
    expect(words.lapses).toEqual([]);

    const poke = setup();
    poke.advance(3 * HOUR);
    poke.seen();
    await poke.loop.tick();
    poke.loop.noticed();
    poke.advance(BID_ANSWER_MS);
    expect(poke.answered()).toBe(1);
    expect(poke.lapses).toEqual([]);
    // A poke with nothing waiting is nothing.
    poke.loop.noticed();
    expect(poke.answered()).toBe(1);
  });

  it('does nothing while paused, with nobody there, or before anyone has spoken to her', async () => {
    const paused = setup({ paused: true });
    paused.advance(5 * HOUR);
    paused.seen();
    await paused.loop.tick();
    expect(paused.nears()).toBe(0);

    const alone = setup();
    alone.advance(5 * HOUR);
    await alone.loop.tick();
    expect(alone.thoughts).toEqual([]);

    const stranger = setup({ spokeAt: null });
    stranger.advance(5 * HOUR);
    stranger.seen();
    await stranger.loop.tick();
    expect(stranger.thoughts).toEqual([]);
  });

  it('waits before trying again when the thought came to nothing', async () => {
    const t = setup({ said: '' });
    t.advance(3 * HOUR);
    t.seen();
    await t.loop.tick();
    expect(t.bids().today).toBe(0);
    t.setSaid('Hello?');
    t.advance(MIN);
    t.seen();
    await t.loop.tick();
    expect(t.thoughts).toHaveLength(1);
    t.advance(BID_RETRY_MS);
    t.seen();
    await t.loop.tick();
    expect(t.thoughts).toHaveLength(2);
    expect(t.bids().today).toBe(1);
  });

  it('reads only a well-formed report', () => {
    expect(readAttention(null, T0)).toBeNull();
    expect(readAttention({ idleMs: -1 }, T0)).toBeNull();
    expect(readAttention({ idleMs: 10, title: 'orphan' }, T0)).toEqual({ at: T0, idleMs: 10 });
    expect(readAttention({ idleMs: 10, app: ' Godot ', appSinceMs: 5, title: 'x' }, T0)).toEqual({ at: T0, idleMs: 10, app: 'Godot', appSinceMs: 5, title: 'x' });
  });
  it('glimpses the app in front and keeps it while they type to her (9 December 2026)', () => {
    const t = setup();
    expect(t.loop.inFront()).toBe('');
    t.seen({ app: 'Figma', title: 'University app mockup' });
    expect(t.loop.inFront()).toBe('In front of them: Figma, "University app mockup".');
    // Her own window in front reports no app.
    t.advance(30_000);
    t.seen({});
    expect(t.loop.inFront()).toBe('In front of them: Figma, "University app mockup".');
    t.advance(3 * MIN);
    expect(t.loop.inFront()).toBe('');
  });
});

describe('a notification in the report (10 December 2026)', () => {
  it('goes along when she may see the screen, and is read off the wire tidied', async () => {
    const make = (see: boolean) => {
      const sent: AttentionReport[] = [];
      const s = createAttention({
        idleSeconds: () => 1, frontmostApp: async () => null, title: async () => null,
        enabled: () => true, mayNotice: () => true, maySee: () => see, denied: () => false,
        send: (r) => sent.push(r), notification: () => ['WhatsApp', 'Sam'],
      });
      return { s, sent };
    };
    const seeing = make(true);
    await seeing.s.report();
    expect(seeing.sent[0]?.notification).toEqual(['WhatsApp', 'Sam']);
    const blind = make(false);
    await blind.s.report();
    expect(blind.sent[0]?.notification).toBeUndefined();
    expect(readAttention({ idleMs: 1, notification: [' WhatsApp ', '', 7, 'Sam'] }, T0)).toEqual({ at: T0, idleMs: 1, notification: ['WhatsApp', 'Sam'] });
  });
});

describe('what the desktop reports', () => {
  function signal(opts: { enabled?: boolean; notice?: boolean; see?: boolean; app?: { bundleId: string; name: string } | null } = {}) {
    const sent: AttentionReport[] = [];
    let now = T0;
    let app = opts.app === undefined ? { bundleId: 'org.godot', name: 'Godot' } : opts.app;
    let titles = 0;
    const s = createAttention({
      idleSeconds: () => 12,
      frontmostApp: async () => app,
      title: async () => { titles++; return ' player.gd '; },
      enabled: () => opts.enabled !== false,
      mayNotice: () => opts.notice !== false,
      maySee: () => opts.see !== false,
      denied: (bundleId) => bundleId === 'com.1password.1password',
      send: (r) => sent.push(r),
      now: () => now,
    });
    return { s, sent, titles: () => titles, advance: (ms: number) => { now += ms; }, front: (a: typeof app) => { app = a; } };
  }

  it('sends idle time, the app, how long it has been in front, and its title', async () => {
    const t = signal();
    await t.s.report();
    t.advance(30_000);
    await t.s.report();
    expect(t.sent).toEqual([
      { idleMs: 12_000, app: 'Godot', appSinceMs: 0, title: 'player.gd' },
      { idleMs: 12_000, app: 'Godot', appSinceMs: 30_000, title: 'player.gd' },
    ]);
    t.front({ bundleId: 'com.apple.Safari', name: 'Safari' });
    await t.s.report();
    expect(t.sent[2]).toMatchObject({ app: 'Safari', appSinceMs: 0 });
  });

  it('sends only idle time when she may not notice, and no title when she may not see', async () => {
    const blind = signal({ notice: false });
    await blind.s.report();
    expect(blind.sent).toEqual([{ idleMs: 12_000 }]);
    expect(blind.titles()).toBe(0);

    const noScreen = signal({ see: false });
    await noScreen.s.report();
    expect(noScreen.sent).toEqual([{ idleMs: 12_000, app: 'Godot', appSinceMs: 0 }]);
  });

  it('says nothing of a denied app, and reads nothing at all when presence is off', async () => {
    const denied = signal({ app: { bundleId: 'com.1password.1password', name: '1Password' } });
    await denied.s.report();
    expect(denied.sent).toEqual([{ idleMs: 12_000 }]);
    expect(denied.titles()).toBe(0);

    const off = signal({ enabled: false });
    await off.s.report();
    expect(off.sent).toEqual([]);
  });
});
