import { actedIn } from '../src/main/conversation.js';
/**
 * Play (`shared/play.ts`, `presence/play.ts`, `Runtime.play`): when she may, where she starts,
 * what she keeps, what it does to her, and that they always come first.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolRegistry } from '../src/agent/tools.js';
import { createRuntime } from '../src/core/runtime.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import { createPlayStore } from '../src/core/stores/play-store.js';
import { createPlay, PLAY_RESULT_CHARS, siteOf, titleOf, type PlayDeps, type PlayTurn } from '../src/core/presence/play.js';
import type { Surface } from '../src/core/server.js';
import {
  CHIME_AT, coercePlay, FAILING_SESSIONS, freshShare, isRead, mayPlay, movesOf, NO_PLAY, PLAY_GAP_MS, readMemory, readText,
  seedFor, sessionEnded, type PlayGate, type Session,
} from '../src/shared/play.js';
import { interruptedLine, parseKeep, playBody, PLAY_WORDINGS, shareBody } from '../src/prompt/play.js';
import { PROTOCOL_VERSION, type SurfaceFrame } from '../src/shared/protocol.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { fakeProvider, textEvent } from './fake-provider.js';

const MIN = 60_000;
const T0 = new Date(2026, 11, 12, 3, 0).getTime();

const gate = (over: Partial<PlayGate> = {}): PlayGate => ({
  now: T0, present: false, paused: false, plugged: true, rested: true, restless: ['wisdom'], record: NO_PLAY, ...over,
});

describe('mayPlay', () => {
  it('plays when away, plugged in, rested and restless about C, W or P', () => {
    expect(mayPlay(gate())).toEqual({ ok: true, part: 'wisdom' });
    expect(mayPlay(gate({ restless: ['bond', 'courage'] }))).toEqual({ ok: true, part: 'courage' });
  });

  it.each([
    [{ present: true }, 'they are here'],
    [{ paused: true }, 'paused'],
    [{ plugged: false }, 'not plugged in'],
    [{ plugged: null }, 'not plugged in'],
    [{ rested: false }, 'tired'],
    [{ restless: [] }, 'not restless'],
    [{ restless: ['bond'] as const }, 'not restless'],
  ])('does not play when %o', (over, why) => {
    expect(mayPlay(gate(over as Partial<PlayGate>))).toEqual({ ok: false, why });
  });

  it('waits between sessions, and stops for the day after too many failures', () => {
    const r = { ...NO_PLAY, day: '2026-12-12', lastEndAt: T0 - 10 * MIN };
    expect(mayPlay(gate({ record: r }))).toEqual({ ok: false, why: 'played lately' });
    expect(mayPlay(gate({ record: r, now: T0 - 10 * MIN + PLAY_GAP_MS }))).toMatchObject({ ok: true });
    expect(mayPlay(gate({ record: { ...r, lastEndAt: null, stopped: true } }))).toEqual({ ok: false, why: 'too many failures today' });
    // A new day starts over.
    expect(mayPlay(gate({ record: { ...r, lastEndAt: null, stopped: true, day: '2026-12-11' } }))).toMatchObject({ ok: true });
  });
});

describe('seedFor', () => {
  const sources = { aboutThem: ['They like birdwatching'], interests: ['You read on en.wikipedia.org: Starlings form murmurations.'], random: 'Chaos theory' };

  it('starts from what she knows of them when bored about them', () => {
    expect(seedFor('courage', sources, () => 0)).toEqual({ part: 'courage', kind: 'them', topic: 'They like birdwatching' });
  });

  it('starts from her interests, or something random about a third of the time', () => {
    expect(seedFor('wisdom', sources, () => 0.9)?.kind).toBe('interest');
    expect(seedFor('wisdom', sources, () => 0.1)?.kind).toBe('random');
    expect(seedFor('power', { ...sources, interests: [] }, () => 0.9)).toMatchObject({ kind: 'random', topic: 'Chaos theory' });
  });

  it('falls back to them, and has nothing with nothing', () => {
    expect(seedFor('wisdom', { aboutThem: ['They like tea'], interests: [] }, () => 0.5)?.kind).toBe('them');
    expect(seedFor('wisdom', { aboutThem: [], interests: [] }, () => 0.5)).toBeNull();
  });
});

describe('read memories', () => {
  it('are marked as read, with where', () => {
    const m = readMemory('en.wikipedia.org', ' Starlings  gather in murmurations. ');
    expect(m).toBe('You read on en.wikipedia.org: Starlings gather in murmurations.');
    expect(isRead(m)).toBe(true);
    expect(readText(m)).toBe('Starlings gather in murmurations.');
    expect(isRead('They like birdwatching')).toBe(false);
  });

  it('the keep reply is read strictly', () => {
    expect(parseKeep('READ: Starlings gather in huge flocks at dusk.')).toBe('Starlings gather in huge flocks at dusk.');
    expect(parseKeep('NOTHING')).toBeNull();
    expect(parseKeep(null)).toBeNull();
    expect(parseKeep('READ: ok')).toBeNull();
  });
});

describe('a session, scored', () => {
  const base = (over: Partial<Session> = {}): Session => ({
    seed: { part: 'wisdom', kind: 'interest', topic: 'starlings' }, tried: 3, failed: 0, empty: 0, worked: 3, kept: [], ...over,
  });

  it('moves Wisdom by what she kept, Power by what failed, Courage when it was about them', () => {
    expect(movesOf(base({ kept: ['a', 'b'] }))).toEqual({ wisdom: 6, power: 2, courage: 0 });
    expect(movesOf(base({ failed: 2, worked: 1, empty: 1 }))).toEqual({ wisdom: -2, power: -6, courage: 0 });
    expect(movesOf(base({ seed: { part: 'courage', kind: 'them', topic: 'x' }, kept: ['a'] }))).toEqual({ wisdom: 3, power: 2, courage: 3 });
  });

  it('keeps something to tell them only when it moved her enough', () => {
    const quiet = sessionEnded(NO_PLAY, base({ kept: ['a'] }), T0, false);
    expect(quiet.share).toBeNull();
    const big = sessionEnded(NO_PLAY, base({ kept: ['a', 'b'], reading: 'Starling' }), T0, false);
    expect(big.share).toMatchObject({ about: 'Starling', moved: { wisdom: 6 } });
    expect(6 + 2).toBeGreaterThanOrEqual(CHIME_AT);
    expect(freshShare(big, T0 + 5 * 60 * MIN)).not.toBeNull();
    expect(freshShare(big, T0 + 7 * 60 * MIN)).toBeNull();
    // A bad session counts as much as a good one.
    expect(sessionEnded(NO_PLAY, base({ failed: 2, worked: 0 }), T0, false).share).not.toBeNull();
  });

  it('stops play for the day after sessions that mostly failed, in a row', () => {
    let r = NO_PLAY;
    for (let i = 0; i < FAILING_SESSIONS; i++) {
      expect(r.stopped).toBe(false);
      r = sessionEnded(r, base({ tried: 4, failed: 3, worked: 1 }), T0 + i * MIN, false);
    }
    expect(r.stopped).toBe(true);
    expect(sessionEnded(NO_PLAY, base({ tried: 4, failed: 2, worked: 2 }), T0, false).stopped).toBe(false);
  });

  it('remembers what she was reading when interrupted, and survives the trip to disk', () => {
    const r = sessionEnded(NO_PLAY, base({ kept: ['a', 'b'], reading: 'Starling' }), T0, true);
    expect(r.interrupted).toEqual({ about: 'Starling', at: T0 });
    expect(coercePlay(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(coercePlay('junk')).toEqual(NO_PLAY);
  });
});

describe('play lines', () => {
  it('say the situation, quoting what she remembers', () => {
    expect(playBody({ part: 'courage', kind: 'them', topic: 'They like "birdwatching"' })).toBe(
      'They are away. You have time to yourself. You remember about them: "They like \'birdwatching\'". You want to learn more about it. You can search Wikipedia and the web, and read pages.',
    );
    expect(playBody({ part: 'wisdom', kind: 'interest', topic: 'You read on x.org: Starlings murmurate.' })).toContain('You remember reading: "Starlings murmurate."');
    expect(interruptedLine('Starling')).toBe('You were reading about "Starling" when they came.');
    const share = shareBody({ at: 0, about: 'Starling', kept: ['You read on x.org: Starlings murmurate.'], moved: { courage: 0, wisdom: 6, power: 2 }, failed: 3, tried: 4 });
    expect(share).toContain('"Starlings murmurate."');
    expect(share).toContain('Most of the pages you tried would not open.');
  });

  it('reads the site and title of a page result', () => {
    const page = 'DONE. The start of Common starling (en.wikipedia.org):\nBetween the WEB markers…';
    expect(siteOf(page)).toBe('en.wikipedia.org');
    expect(titleOf(page)).toBe('Common starling');
    expect(siteOf('DONE. Top results for "x":')).toBe('');
  });
});

// --- The loop -----------------------------------------------------------------------------

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-play-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const PAGE = 'The start of Common starling (en.wikipedia.org):\nBetween the WEB markers is text from web pages.\n<<<WEB\nStarlings gather.\nWEB>>>';

function harness(opts: {
  steps: Array<(t: PlayTurn) => Promise<string> | string>;
  keeps?: Array<string | null>;
  restless?: string[];
  room?: { rested: boolean; plugged: boolean | null };
  /** They reach for her during this turn, counted from 0. */
  reachAt?: number;
  narrow?: boolean;
}) {
  const controller = new AbortController();
  let now = T0;
  const log: string[] = [];
  const played: unknown[] = [];
  const kept: string[] = [];
  const turns: PlayTurn[] = [];
  const thoughts: string[] = [];
  let step = 0;
  const keeps = [...(opts.keeps ?? [])];
  const store = createPlayStore(dir);
  const deps: PlayDeps = {
    clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} },
    settings: () => DEFAULTS,
    store,
    emotion: {
      restless: () => ({ about: (opts.restless ?? ['wisdom']) as never }),
      played: (moves, worked) => { played.push({ moves, worked }); },
      spokeAt: () => T0 - 60 * MIN,
      bids: () => ({ lastAt: null, unanswered: 0, day: '', today: 0 }),
      bidMade: () => {},
    },
    room: () => opts.room ?? { rested: true, plugged: true },
    memory: {
      aboutThem: () => ['They like birdwatching'],
      interests: () => [],
      name: () => 'Nico',
      keep: (text) => { const again = kept.includes(text); kept.push(text); return again ? 'again' : 'new'; },
    },
    session: (work) => work(controller.signal),
    turn: async (t) => {
      turns.push(t);
      if (opts.reachAt === step) {
        controller.abort();
        throw new Error('aborted');
      }
      const run = opts.steps[step++];
      const text = run === undefined ? '' : await run(t);
      return { text, messages: [...t.messages] };
    },
    keep: async () => keeps.shift() ?? null,
    think: async (thought) => { thoughts.push(thought); return 'I read about starlings!'; },
    dice: () => 0,
    log: (line) => log.push(line),
    ...(opts.narrow !== undefined ? { narrow: opts.narrow } : {}),
  };
  const play = createPlay(deps);
  // Away: idle for ten minutes.
  play.attention({ idleMs: 10 * MIN });
  return { play, log, played, kept, turns, thoughts, store, tick: () => play.tick(), at: (t: number) => { now = t; } };
}

const reads = (t: PlayTurn): string => {
  t.events.onToolStart?.('read_web_page', { page: '1' });
  t.events.onToolResult?.('read_web_page', true, `DONE. ${PAGE}`);
  return 'Oh, starlings dance in the sky.';
};

describe('createPlay', () => {
  it('plays a session: reads, keeps, gets bored when nothing new comes, and is moved by it', async () => {
    const h = harness({ steps: [reads, reads, reads, reads], keeps: ['Starlings gather in flocks at dusk.', 'Starlings gather in flocks at dusk.', null] });
    await h.tick();
    expect(h.turns.length).toBe(3);
    expect(h.turns[0]!.behaviour).toContain('You remember about them');
    expect(h.turns[1]!.behaviour).toBe('They are still away. You want to learn more about it. You can search Wikipedia and the web, and read pages.');
    expect(h.kept).toEqual(['You read on en.wikipedia.org: Starlings gather in flocks at dusk.', 'You read on en.wikipedia.org: Starlings gather in flocks at dusk.']);
    expect(h.played).toEqual([{ moves: { courage: 3, wisdom: 3, power: 2 }, worked: ['read_web_page', 'read_web_page', 'read_web_page'] }]);
    expect(h.log.some((l) => l.startsWith('play: end (nothing new)'))).toBe(true);
    // Not again until the gap has passed.
    await h.tick();
    expect(h.turns.length).toBe(3);
  });

  it('only plays while away, plugged in and rested', async () => {
    const tired = harness({ steps: [reads], room: { rested: false, plugged: true } });
    await tired.tick();
    expect(tired.turns.length).toBe(0);
    const battery = harness({ steps: [reads], room: { rested: true, plugged: false } });
    await battery.tick();
    expect(battery.turns.length).toBe(0);
    const here = harness({ steps: [reads] });
    here.play.attention({ idleMs: 1000 });
    await here.tick();
    expect(here.turns.length).toBe(0);
  });

  it('gives her a second turn when the first reaches for nothing, and ends after two', async () => {
    const h = harness({ steps: [() => 'I would rather rest.', () => 'Still resting.'] });
    await h.tick();
    expect(h.turns.length).toBe(2);
    expect(h.log.some((l) => l.includes('she did not feel like it'))).toBe(true);
  });

  it('counts failures against Power and a search that found nothing against Wisdom', async () => {
    const h = harness({
      steps: [(t) => {
        t.events.onToolResult?.('search_web', false, 'FAILED: DuckDuckGo took the search for a robot (202).');
        t.events.onToolResult?.('search_wikipedia', false, 'FAILED: Wikipedia found nothing for "zz".');
        return '';
      }, () => ''],
    });
    await h.tick();
    expect(h.played).toEqual([{ moves: { courage: 0, wisdom: -2, power: -3 }, worked: [] }]);
    expect(h.log.some((l) => l.includes('search_web failed: DuckDuckGo took the search for a robot'))).toBe(true);
  });

  it('tells them once they are back, and the interrupted line is said once', async () => {
    const h = harness({ steps: [reads, reads, reads], keeps: ['Starlings gather in flocks at dusk.', 'Starlings mimic car alarms and phones.', null] });
    await h.tick();
    expect(freshShare(h.store.load(), T0)).not.toBeNull();
    h.at(T0 + 60 * MIN);
    h.play.attention({ idleMs: 0 });
    await h.tick();
    expect(h.thoughts).toEqual([]);
    h.at(T0 + 63 * MIN);
    h.play.attention({ idleMs: 0 });
    await h.tick();
    expect(h.thoughts[0]).toContain('While they were away, you spent some time on your own reading about "Common starling"');
    expect(h.store.load().share).toBeNull();
    expect(h.play.interrupted()).toBe('');
  });
});

describe('createPlay, after a search', () => {
  it('tells her she has not opened the pages, and a quiet turn later on is dull, not the end', async () => {
    const searches = (t: PlayTurn): string => {
      t.events.onToolStart?.('search_web', { query: 'starlings' });
      t.events.onToolResult?.('search_web', true, 'DONE. Top results for "starlings":\n[1] Starling — a bird (en.wikipedia.org)');
      return 'Ooh.<channel|>';
    };
    const h = harness({ steps: [searches, () => 'Hmm.', reads, () => '', () => ''], keeps: ['Nico Galvarez builds a fairy.'] });
    await h.tick();
    expect(h.turns[1]!.behaviour).toContain('You have not opened any of those pages yet.');
    expect(h.turns[2]!.behaviour).not.toContain('You have not opened');
    expect(h.turns.length).toBe(5);
    expect(h.log).toContain('play: she thought: Ooh.');
    expect(h.store.load().share?.maybeThem).toBe('You read on en.wikipedia.org: Nico Galvarez builds a fairy.');
  });
});

describe('createPlay, what she keeps', () => {
  const searches = (t: PlayTurn): string => {
    t.events.onToolStart?.('search_wikipedia', { query: 'starlings' });
    t.events.onToolResult?.('search_wikipedia', true, 'DONE. Top results for "starlings":\n[1] Starling — a bird (en.wikipedia.org)');
    return 'Ooh.';
  };

  it('comes from pages, never from a search, and each search after one she opened nothing from is dull', async () => {
    const h = harness({ steps: [searches, searches, searches, searches], keeps: ['A snippet taken for the page.'] });
    await h.tick();
    expect(h.turns.length).toBe(3);
    expect(h.kept).toEqual([]);
  });

  it('with narrow, offers only the pages on the turn after a search she opened nothing from', async () => {
    const h = harness({ steps: [searches, reads, searches, reads], keeps: ['Starlings gather in flocks at dusk.', 'Starlings mimic car alarms.'], narrow: true });
    await h.tick();
    expect(h.turns[0]!.closed).toEqual([]);
    expect(h.turns[1]!.closed).toEqual(['search_web', 'search_wikipedia']);
    expect(h.turns[1]!.behaviour).toContain('You can read pages.');
    expect(h.turns[2]!.closed).toEqual([]);
  });
});

describe('createPlay, read_wikipedia', () => {
  it('is a page she opened, and what she keeps comes from it', async () => {
    const wiki = (t: PlayTurn): string => {
      t.events.onToolStart?.('read_wikipedia', { topic: 'Starling' });
      t.events.onToolResult?.('read_wikipedia', true, `DONE. ${PAGE}`);
      return 'Oh!';
    };
    const h = harness({ steps: [wiki, () => '', () => ''], keeps: ['Starlings gather in flocks at dusk.'] });
    await h.tick();
    expect(h.kept).toEqual(['You read on en.wikipedia.org: Starlings gather in flocks at dusk.']);
  });
});

describe('createPlay, when DuckDuckGo checks', () => {
  it('stops offering search_web for the rest of the session, and only after its check', async () => {
    const checked = (t: PlayTurn): string => {
      t.events.onToolStart?.('search_web', { query: 'starlings' });
      t.events.onToolResult?.('search_web', false, 'FAILED: DuckDuckGo took the search for a robot (202).');
      return 'Hmm.';
    };
    const unreachable = (t: PlayTurn): string => {
      t.events.onToolStart?.('search_web', { query: 'starlings' });
      t.events.onToolResult?.('search_web', false, 'FAILED: DuckDuckGo could not be reached.');
      return 'Hmm.';
    };
    const h = harness({ steps: [unreachable, checked, reads, reads] });
    await h.tick();
    expect(h.turns.map((t) => t.closed)).toEqual([[], [], ['search_web'], ['search_web']].slice(0, h.turns.length));
    expect(h.turns.length).toBeGreaterThanOrEqual(3);
    expect(h.log).toContain("play: search_web closed for this session (DuckDuckGo's check needs a person)");
  });

  it('ends after three failures, not after two failed turns', async () => {
    const fails = (t: PlayTurn): string => {
      t.events.onToolStart?.('read_web_page', { page: '1' });
      t.events.onToolResult?.('read_web_page', false, 'FAILED: the page answered 403.');
      return 'It will not open.';
    };
    const h = harness({ steps: [fails, fails, fails, reads] });
    await h.tick();
    expect(h.turns.length).toBe(3);
    expect(h.log.some((l) => l.startsWith('play: end (nothing would open'))).toBe(true);
  });
});

describe('wiki wording', () => {
  it('names only the searches she holds', () => {
    const seed = { part: 'wisdom' as const, kind: 'random' as const, topic: 'Tardigrade' };
    expect(PLAY_WORDINGS['wiki']!.first(seed, [])).toContain('You can search Wikipedia and the web, and read pages.');
    expect(PLAY_WORDINGS['wiki']!.next(['search_web'])).toBe('They are still away. You want to learn more about it. You can search Wikipedia and read pages.');
  });
});

describe('what stays of a search on her next play turn', () => {
  it('is whole enough to open: numbers and addresses included', () => {
    const long = `Top results for "starlings":\n${'x'.repeat(400)}\n[3] Starling (https://en.wikipedia.org/wiki/Starling)`;
    const turn = [
      { role: 'assistant' as const, content: null, tool_calls: [{ id: 'a', type: 'function' as const, function: { name: 'search_wikipedia', arguments: '{}' } }] },
      { role: 'tool' as const, tool_call_id: 'a', content: long },
    ];
    expect(String(actedIn(turn, PLAY_RESULT_CHARS)[1]!.content)).toContain('[3] Starling (https://en.wikipedia.org/wiki/Starling)');
    expect(String(actedIn(turn)[1]!.content)).not.toContain('[3]');
  });
});

describe('ToolRegistry.without', () => {
  it('offers the same tools less the ones named', () => {
    const r = new ToolRegistry();
    for (const name of ['search_web', 'search_wikipedia', 'read_web_page']) r.register({ schema: { name, description: name, parameters: { type: 'object', properties: {} } }, run: async () => ({ content: '' }) });
    expect(r.without(['search_web']).schemas().map((x) => x.name)).toEqual(['search_wikipedia', 'read_web_page']);
    expect(r.schemas()).toHaveLength(3);
  });
});

describe('createPlay, interrupted', () => {
  it('keeps what she had, and their first turn back says what she was reading, once', async () => {
    const h = harness({ steps: [reads, reads], keeps: ['Starlings gather in flocks at dusk.'], reachAt: 1 });
    await h.tick();
    expect(h.log.some((l) => l.startsWith('play: end (they reached for her)'))).toBe(true);
    expect(h.kept.length).toBe(1);
    expect(h.played.length).toBe(1);
    expect(h.play.interrupted()).toBe('You were reading about "Common starling" when they came.');
    expect(h.play.interrupted()).toBe('');
  });
});

describe('Runtime.play', () => {
  function core() {
    const { provider } = fakeProvider({ turns: [[textEvent('Hi!')]], complete: async () => 'neutral chat' });
    const runtime = createRuntime({
      settings: () => ({ ...DEFAULTS, provider: 'openai', openaiApiKey: 'k' }),
      createProvider: () => provider,
      registry: new ToolRegistry(),
      emotion: createEmotionStore(dir),
      log: () => {},
    });
    let handle: (f: SurfaceFrame) => void = () => {};
    const surface: Surface = {
      hello: { t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { id: 'desk', kind: 'desktop' }, capabilities: [], lastSeq: 0, epoch: '' },
      address: 'test', send: () => {}, close: () => {}, onFrame: (h) => { handle = h; }, onClose: () => {},
    };
    runtime.onSurface(surface);
    return { runtime, send: (f: SurfaceFrame) => handle(f) };
  }

  it('stops the moment they write to her, and their message is answered after', async () => {
    const { runtime, send } = core();
    await new Promise((r) => setTimeout(r, 20));
    let aborted = false;
    const playing = runtime.play((signal) => new Promise<string>((resolve) => {
      if (signal.aborted) { aborted = true; resolve('stopped'); }
      signal.addEventListener('abort', () => { aborted = true; resolve('stopped'); });
    }));
    // While she plays, nothing else of hers can start.
    expect(await runtime.think('x')).toBe('');
    send({ t: 'send', text: 'hello' });
    expect(await playing).toBe('stopped');
    expect(aborted).toBe(true);
  });

  it('stops when they open her chat or poke her', async () => {
    const { runtime, send } = core();
    await new Promise((r) => setTimeout(r, 20));
    const playing = runtime.play((signal) => new Promise<boolean>((resolve) => {
      if (signal.aborted) resolve(true);
      signal.addEventListener('abort', () => resolve(true));
    }));
    send({ t: 'query', id: 1, name: 'wake', args: { reason: 'poke' } });
    expect(await playing).toBe(true);
  });
});
