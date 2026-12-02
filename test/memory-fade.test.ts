/**
 * memory.md: what she is told fades unless she uses it, gets stronger each time she does, and is
 * core once she has used it often.
 *
 * The arithmetic is `retention.test.ts`. This is the store it is wired to: the real stores in a
 * temporary data directory under a clock the test moves, the real tools through the registry, and
 * a scripted provider in place of a model.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeTools } from '../src/agent/merged-tools.js';
import { createMemoryTools, RECALL_EMPTY } from '../src/agent/recall.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { createQueries } from '../src/core/queries.js';
import { createEmotionStore, createMemoryStore, createNotesStore, createSessionStore } from '../src/core/stores/index.js';
import { createConversation, type MemoryStore } from '../src/main/conversation.js';
import { knownBody, snapshotBody, TURN_NUDGE_SYSTEM } from '../src/prompt/memory.js';
import { search } from '../src/shared/lookup.js';
import {
  addCues,
  applyWrite,
  coerceMemory,
  EMPTY,
  entryId,
  FACT_BUDGET,
  factTokens,
  fadeMemory,
  findEntry,
  isCore,
  MAX_PREFERENCES,
  prefer,
  remember,
  traceOf,
  useEntries,
  type Entry,
  type Memory,
} from '../src/shared/memory.js';
import { makeState } from '../src/shared/emotion.js';
import { stageOf } from '../src/shared/retention.js';
import { DEFAULTS } from '../src/shared/settings.js';
import { fakeProvider, textEvent } from './fake-provider.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 2, 9);
const NAME: Pick<Entry, 'kind' | 'text'> = { kind: 'fact', text: 'Their name is Dylan.' };

let dir = '';
let clock = T0;
const now = (): number => clock;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'navi-fade-'));
  clock = T0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Core's composition of memory, as `src/core/main.ts` wires it. */
function core() {
  const memory = createMemoryStore(dir, now);
  const sessions = createSessionStore(dir, now);
  const registry = new ToolRegistry();
  for (const t of mergeTools(createMemoryTools({ load: memory.load, save: (m) => { memory.save(m); }, past: sessions, now }))) registry.register(t);
  let handed: Entry[] = [];
  const lookUp = (message: string): string[] => {
    const found = search({ memory: memory.load(), sessions: sessions.list() }, message, now());
    handed = found.entries.filter((e): e is Entry => e !== null);
    return found.lines;
  };
  const store: MemoryStore = {
    snapshot: () => snapshotBody(memory.load()),
    known: () => knownBody(memory.load()),
    episode: () => {},
    prefer: (text, liked) => { memory.save(prefer(memory.load(), text, liked, now(), { core: true })); },
    write: (w) => {
      const r = applyWrite(memory.load(), w, now());
      if (r.ok) memory.save(r.memory);
    },
    again: (id, said) => {
      const entry = findEntry(memory.load(), id);
      if (!('error' in entry)) memory.save(addCues(useEntries(memory.load(), [entry], now()), entry, said));
    },
    used: () => {
      memory.save(useEntries(memory.load(), handed, now()));
      handed = [];
    },
  };
  const query = createQueries({ memory, sessions, notes: createNotesStore(dir), emotion: createEmotionStore(dir) });
  return { memory, registry, store, lookUp, query };
}

const texts = (m: Memory): string[] => m.facts.map((f) => f.text);

describe('short-term: something saved starts weak and fades by the clock', () => {
  it('is held and findable, and is not in her snapshot', () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    expect(texts(c.memory.load())).toEqual([NAME.text]);
    expect(stageOf(traceOf(c.memory.load(), NAME)!)).toBe('short-term');
    expect(c.store.snapshot()).toBe('');
    expect(c.store.known!()).toBe(`${entryId('fact', NAME.text)}: ${NAME.text}`);
    expect(c.lookUp("What's my name?")).toEqual([NAME.text]);
  });

  it('is removed once it has faded to nothing, and time passes while the app is closed', () => {
    core().store.write!({ kind: 'like', text: 'this song' });
    core().store.write!({ kind: 'fact', text: 'They had toast this morning.' });

    clock = T0 + DAY;
    expect(texts(core().memory.load())).toEqual(['They had toast this morning.']);

    clock = T0 + 2 * DAY;
    // A new store on the same directory: the app was closed and reopened.
    const reopened = core();
    expect(reopened.memory.load()).toMatchObject({ facts: [], relationship: { likes: [] }, traces: {} });
    expect(reopened.lookUp('What did I have this morning?')).toEqual([]);
    expect(JSON.parse(readFileSync(join(dir, 'memory.json'), 'utf8'))).toMatchObject({ facts: [], traces: {} });
  });

  it('is the same object, and nothing is written, when nothing has faded', () => {
    const m = remember(structuredClone(EMPTY), NAME.text, T0);
    expect(fadeMemory(m, T0 + HOUR).memory).toBe(m);
  });
});

describe('long-term: each use makes it stronger and slower to fade', () => {
  it('found twice by the search, it is there after a gap an unused one does not survive', async () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    c.store.write!({ kind: 'fact', text: 'They had toast this morning.' });

    for (const minutes of [1, 2]) {
      clock = T0 + minutes * 60_000;
      expect(c.lookUp("What's my name?")).toEqual([NAME.text]);
      c.store.used!();
    }
    expect(traceOf(c.memory.load(), NAME)).toMatchObject({ uses: 2, strength: 1, core: false });

    clock = T0 + 2 * DAY;
    expect(texts(core().memory.load())).toEqual([NAME.text]);
  });

  it('is not used by a search whose turn was never scored', () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    c.lookUp("What's my name?");
    expect(traceOf(c.memory.load(), NAME)!.uses).toBe(0);
  });

  it('is used when her recall tool finds it, which also gives her its id', async () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    clock = T0 + HOUR;
    const result = await c.registry.run('recall', { query: 'name' });
    expect(result.content).toContain(`- ${entryId('fact', NAME.text)}: ${NAME.text}`);
    expect(traceOf(c.memory.load(), NAME)!.uses).toBe(1);
    expect((await c.registry.run('recall', { query: 'holiday' })).content).toContain(RECALL_EMPTY);
  });

  it('is used when they tell her the same thing again', async () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    clock = T0 + DAY;
    await c.registry.run('save_memory', { text: NAME.text });
    expect(texts(c.memory.load())).toEqual([NAME.text]);
    expect(traceOf(c.memory.load(), NAME)).toMatchObject({ uses: 1, credit: 1 });
  });

  it('keeps how well it was held when it is corrected', async () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: 'They live in Leeds.' });
    clock = T0 + DAY;
    c.lookUp('Where do I live?');
    c.store.used!();
    await c.registry.run('save_memory', { text: 'They live in Bristol.', replaces: entryId('fact', 'They live in Leeds.') });
    const m = c.memory.load();
    expect(texts(m)).toEqual(['They live in Bristol.']);
    expect(traceOf(m, { kind: 'fact', text: 'They live in Bristol.' })!.uses).toBe(1);
    expect(traceOf(m, { kind: 'fact', text: 'They live in Leeds.' })).toBeUndefined();
  });
});

describe('core: used often enough, it stops fading and is always in front of her', () => {
  it('her owner\'s name, asked for on three days, is in her snapshot and stays', () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    for (const day of [1, 2, 3]) {
      clock = T0 + day * DAY;
      expect(c.store.snapshot()).toBe('');
      c.lookUp("What's my name?");
      c.store.used!();
    }
    expect(isCore(c.memory.load(), NAME)).toBe(true);
    expect(c.store.snapshot()).toBe(`${entryId('fact', NAME.text)}: ${NAME.text}`);

    clock = T0 + 400 * DAY;
    expect(core().store.snapshot()).toBe(`${entryId('fact', NAME.text)}: ${NAME.text}`);
  });

  it('is what liked and not liked write, and what Settings adds by hand', () => {
    const c = core();
    c.store.prefer('short answers', true);
    c.query('memory:remember', 'They are left-handed.');
    clock = T0 + 30 * DAY;
    expect(core().store.snapshot()).toBe([
      `${entryId('fact', 'They are left-handed.')}: They are left-handed.`,
      `${entryId('like', 'short answers')}: They like: short answers`,
    ].join('\n'));
  });

  it('is never pushed out by what is not: the oldest that is not core goes first', () => {
    let m = structuredClone(EMPTY) as Memory;
    m = prefer(m, 'short answers', true, T0, { core: true });
    for (let i = 0; i < MAX_PREFERENCES + 2; i++) m = prefer(m, `thing ${i}`, true, T0 + i);
    expect(m.relationship.likes).toHaveLength(MAX_PREFERENCES);
    expect(m.relationship.likes).toContain('short answers');

    let f = remember(structuredClone(EMPTY), 'They live in Leeds.', T0, { core: true });
    for (let i = 0; i < 200; i++) f = remember(f, `Fact number ${i} is about something they said once.`, T0 + i);
    expect(texts(f)).toContain('They live in Leeds.');
    expect(texts(f)).not.toContain('Fact number 0 is about something they said once.');
    expect(factTokens(f.facts.filter((x) => x.text !== 'They live in Leeds.'))).toBeLessThanOrEqual(FACT_BUDGET);
  });
});

describe('a memory.json from before memories faded', () => {
  it('loads, and everything in it is core, as it was', () => {
    writeFileSync(join(dir, 'memory.json'), JSON.stringify({
      relationship: { likes: ['short answers'], dislikes: [] },
      facts: [{ id: 'a', text: 'They live in Leeds.', at: 1000 }],
      episodes: [],
    }));
    const c = core();
    clock = T0 + 400 * DAY;
    expect(c.store.snapshot()).toBe([
      `${entryId('fact', 'They live in Leeds.')}: They live in Leeds.`,
      `${entryId('like', 'short answers')}: They like: short answers`,
    ].join('\n'));
    // Something told after that is short-term beside them.
    c.store.write!({ kind: 'fact', text: NAME.text });
    expect(c.store.snapshot()).not.toContain('Dylan');
    expect(coerceMemory(JSON.parse(readFileSync(join(dir, 'memory.json'), 'utf8')))).toEqual(c.memory.load());
  });
});

describe('the conversation', () => {
  function talk(c: ReturnType<typeof core>, nudge: (said: string) => string, type: 'chat' | 'question' = 'chat') {
    const { provider } = fakeProvider({
      turns: Array.from({ length: 6 }, () => [textEvent('ok')]),
      complete: async (req) => (req.system === TURN_NUDGE_SYSTEM ? nudge(req.user) : 'NOTHING'),
    });
    const scored: Array<{ lookupsFound?: number }> = [];
    const state = makeState();
    const conversation = createConversation({
      settings: () => ({ ...DEFAULTS }),
      createProvider: () => provider,
      registry: new ToolRegistry(),
      emotion: { load: () => state, record: (o: { lookupsFound?: number }) => { scored.push(o); return { state, changes: [] } as never; } } as never,
      memory: c.store,
      lookUp: c.lookUp,
      emit: () => {},
      classify: async () => ({ sentiment: 'neutral', clarity: 'clear', type }),
    });
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
    return { conversation, scored, settle };
  }

  it('strengthens what she holds when they tell her again, and saves nothing twice', async () => {
    const c = core();
    const { conversation, settle } = talk(c, (user) => (user.includes('Dylan') ? 'FACT: The user is Dylan.' : 'FACT: Their name is Dylan.'));
    await conversation.send('My name is Dylan.');
    await settle();
    expect(texts(c.memory.load())).toEqual(['The user is Dylan.']);
    // Found by the words they told her in, which the sentence the model wrote does not have.
    expect(traceOf(c.memory.load(), { kind: 'fact', text: 'The user is Dylan.' })!.cues).toEqual(['name']);
    expect(c.lookUp("What's my name?")).toEqual(['The user is Dylan.']);

    clock = T0 + DAY;
    await conversation.send('Remember, I am Dylan.');
    await settle();
    expect(texts(c.memory.load())).toEqual(['The user is Dylan.']);
    expect(traceOf(c.memory.load(), { kind: 'fact', text: 'The user is Dylan.' })!.uses).toBe(1);

    // The model repeating her memory back at a message that did not say it is not being told again.
    clock = T0 + 2 * DAY;
    await conversation.send('Nice weather today.');
    await settle();
    expect(traceOf(c.memory.load(), { kind: 'fact', text: 'The user is Dylan.' })!.uses).toBe(1);
  });

  it('counts what the search handed her as found, and as a use, once the turn is scored', async () => {
    const c = core();
    c.store.write!({ kind: 'fact', text: NAME.text });
    const { conversation, scored } = talk(c, () => 'NOTHING', 'question');

    clock = T0 + HOUR;
    await conversation.send("What's my name?");
    expect(scored[0]).toMatchObject({ lookupsFound: 1 });
    expect(traceOf(c.memory.load(), NAME)!.uses).toBe(1);

    await conversation.send('What is the capital of France?');
    expect(scored[1]!.lookupsFound ?? 0).toBe(0);
    expect(traceOf(c.memory.load(), NAME)!.uses).toBe(1);
  });
});
