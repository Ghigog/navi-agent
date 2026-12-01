/**
 * NAV-156 through core's runtime: a failure puts her to sleep, nothing is said for her, a message
 * sent then is not taken, and the warm-up is retried until it works. Fake surfaces, no network.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StreamEvent, StreamRequest } from '../src/agent/client.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { createRuntime, MAX_QUEUED, RETRY_FIRST_MS, RETRY_MAX_MS } from '../src/core/runtime.js';
import { createDiagnosticsStore } from '../src/core/stores/diagnostics-store.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import type { Surface } from '../src/core/server.js';
import { PROTOCOL_VERSION, type CoreFrame, type SurfaceFrame, type WireEvent } from '../src/shared/protocol.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { fakeProvider, textEvent, toolCallEvent } from './fake-provider.js';

const START = 1_000_000;
let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'navi-asleep-'));
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

/** Lets everything that is ready run, without reaching any retry. */
const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(10); };
const advance = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };

const refused = (): Error => new TypeError('fetch failed');

/** A model that fails while `error` is set, and otherwise says what `reply` yields. */
function model() {
  const state = {
    error: null as Error | null,
    reply: (_req: StreamRequest): StreamEvent[] => [textEvent('hi')],
    /** When each request was made, in ms from the start. */
    at: [] as number[],
  };
  const fake = fakeProvider({
    stream: (req) => {
      state.at.push(Date.now() - START);
      const { error } = state;
      return (async function* () {
        if (error) throw error;
        yield* state.reply(req);
      })();
    },
  });
  return { state, ...fake };
}

function core(initial: Partial<Settings> = {}) {
  let settings: Settings = { ...DEFAULTS, ...initial };
  const m = model();
  const registry = new ToolRegistry();
  registry.register({
    schema: { name: 'save_note', description: 'save', parameters: { type: 'object', properties: {} } },
    run: async () => ({ content: 'ok' }),
  });
  const diagnostics = createDiagnosticsStore(dir);
  const frames: CoreFrame[] = [];
  let created = 0;
  const runtime = createRuntime({
    settings: () => settings,
    createProvider: (s) => {
      created++;
      if (s.provider === 'openai' && s.openaiApiKey === '') throw new Error('No OpenAI key is set.');
      return m.provider;
    },
    registry,
    emotion: createEmotionStore(dir),
    diagnostics,
    log: () => {},
    query: (_name, args) => {
      settings = { ...settings, ...(args as Partial<Settings>) };
      return {};
    },
  });
  const connect = (id = 'desk'): ((frame: SurfaceFrame) => void) => {
    let handle: (f: SurfaceFrame) => void = () => {};
    const surface: Surface = {
      hello: { t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { id, kind: 'desktop' }, capabilities: [], lastSeq: 0, epoch: '' },
      address: 'test',
      send: (f) => { if (id === 'desk') frames.push(f); },
      close: () => {},
      onFrame: (h) => { handle = h; },
      onClose: () => {},
    };
    runtime.onSurface(surface);
    return (frame) => handle(frame);
  };
  /** Everything but the provider and mood announcements. */
  const events = (): WireEvent[] =>
    frames.flatMap((f) => (f.t === 'event' && f.event.type !== 'provider' && f.event.type !== 'emotion' ? [f.event] : []));
  const take = (): WireEvent[] => {
    const out = events();
    frames.length = 0;
    return out;
  };
  const send = connect();
  return {
    runtime, send, connect, events, take, diagnostics, m,
    say: (text = 'hello') => send({ t: 'send', text }),
    wake: (reason: string) => send({ t: 'query', id: 1, name: 'wake', args: { reason } }),
    change: (patch: Partial<Settings>) => send({ t: 'query', id: 2, name: 'model:settings', args: patch }),
    created: () => created,
    kinds: () => diagnostics.list().map((d) => d.kind).reverse(),
  };
}

/** A core whose first warm-up found nothing listening, with those events cleared away. */
async function asleep(initial: Partial<Settings> = {}) {
  const c = core(initial);
  c.m.state.error = refused();
  c.runtime.warmUp();
  await settle();
  c.take();
  c.m.state.at.length = 0;
  return c;
}

const SLEEPING = { type: 'state', state: 'asleep', kind: 'model_unreachable' } as const;
const NOT_TAKEN = { ...SLEEPING, accepted: false, from: 'desk' } as const;
const READY = { type: 'presence', state: 'ready' } as const;

describe('falling asleep', () => {
  it('on a warm-up that fails: a state with no text, and no ready', async () => {
    const c = core();
    c.m.state.error = refused();
    c.runtime.warmUp();
    await settle();
    expect(c.events()).toEqual([{ type: 'presence', state: 'warming' }, SLEEPING]);
    expect(c.kinds()).toEqual(['model_unreachable']);
  });

  it('on a turn that fails: the message is handed back and those queued behind it', async () => {
    const c = core();
    c.m.state.error = refused();
    c.say('one');
    c.say('two');
    await settle();
    const turn = c.take();
    expect(turn.map((e) => e.type)).toEqual(['user', 'start', 'state', 'state']);
    expect(turn.slice(2)).toEqual([NOT_TAKEN, NOT_TAKEN]);
    // Only the message that was tried reached the model.
    expect(c.m.streams).toHaveLength(1);
    expect(c.diagnostics.list()[0]).toMatchObject({ kind: 'model_unreachable', detail: 'fetch failed' });
  });

  it('does not ask for a message again once she has said or done part of it', async () => {
    const c = core();
    let first = true;
    c.m.state.reply = () => {
      if (first) { first = false; return [textEvent('half'), toolCallEvent('save_note')]; }
      throw refused();
    };
    c.say();
    await settle();
    expect(c.events().at(-1)).toEqual(SLEEPING);
  });

  it('does not interrupt a reply when the settings change to a keyless provider part-way', async () => {
    const c = core();
    let release = (): void => {};
    c.m.provider.stream = () => (async function* () {
      await new Promise<void>((r) => { release = r; });
      yield textEvent('hi');
    })();
    c.say();
    await settle();
    c.change({ provider: 'openai' });
    await settle();
    release();
    await settle();
    expect(c.events().map((e) => e.type)).toEqual(['user', 'start', 'delta', 'done']);
  });

  it('tells a surface that connects while she is asleep', async () => {
    const c = await asleep();
    c.connect('phone');
    await settle();
    expect(c.events()).toEqual([SLEEPING]);
  });

  it('shows a model still loading as waking, and wakes when it is there', async () => {
    const c = core();
    c.m.state.error = new Error('503 llm server loading model');
    c.runtime.warmUp();
    await settle();
    expect(c.events().at(-1)).toEqual({ type: 'state', state: 'waking', kind: 'model_loading' });
    c.m.state.error = null;
    await advance(RETRY_FIRST_MS);
    expect(c.events().at(-1)).toEqual(READY);
  });
});

describe('a message sent while she is asleep', () => {
  it('is not answered, is handed back, and makes one health check', async () => {
    const c = await asleep();
    c.say('are you there?');
    await settle();
    expect(c.events()).toEqual([NOT_TAKEN]);
    expect(c.m.streams).toHaveLength(2);
    expect(c.m.streams[1]!.messages).toEqual([]);
    // Not even read for its mood.
    expect(c.m.completes).toEqual([]);
  });

  it('is answered when sent again after she wakes, and was never in the history', async () => {
    const c = await asleep();
    c.say('first try');
    c.m.state.error = null;
    await advance(RETRY_FIRST_MS);
    expect(c.take()).toEqual([NOT_TAKEN, READY]);
    c.say('second try');
    await settle();
    expect(c.events().map((e) => e.type)).toEqual(['user', 'start', 'delta', 'done']);
    expect(JSON.stringify(c.m.streams.at(-1)!.messages)).not.toContain('first try');
  });

  it('makes no second check while one is still running', async () => {
    const c = await asleep();
    c.m.state.error = null;
    let release = (): void => {};
    c.m.provider.stream = () => {
      c.m.state.at.push(Date.now() - START);
      return (async function* () {
        await new Promise<void>((r) => { release = r; });
        yield textEvent('hi');
      })();
    };
    c.say('one');
    c.say('two');
    await settle();
    expect(c.m.state.at).toHaveLength(1);
    release();
    await settle();
    expect(c.events()).toEqual([NOT_TAKEN, NOT_TAKEN, READY]);
  });
});

describe('waking', () => {
  it('retries after 5, 10, 20, 40 and then every 60 seconds, quietly', async () => {
    const c = await asleep();
    await advance(5000 + 10_000 + 20_000 + 40_000 + 60_000 + 60_000);
    const waits = c.m.state.at.map((at, i, all) => at - (i === 0 ? 0 : all[i - 1]!));
    expect(waits).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000]);
    expect([RETRY_FIRST_MS, RETRY_MAX_MS]).toEqual([5000, 60_000]);
    // Nothing flickers while she sleeps, and a night of retries is one diagnostic.
    expect(c.events()).toEqual([]);
    expect(c.kinds()).toEqual(['model_unreachable']);
  });

  it('emits ready on success and stops retrying', async () => {
    const c = await asleep();
    c.m.state.error = null;
    await advance(RETRY_FIRST_MS);
    expect(c.events()).toEqual([READY]);
    await advance(10 * RETRY_MAX_MS);
    expect(c.m.state.at).toEqual([RETRY_FIRST_MS]);
  });

  it('starts the backoff again at 5 seconds the next time she falls asleep', async () => {
    const c = await asleep();
    await advance(15_000);
    c.m.state.error = null;
    await advance(20_000);
    expect(c.events()).toEqual([READY]);
    c.m.state.error = refused();
    c.say();
    await settle();
    c.m.state.at.length = 0;
    const from = Date.now() - START;
    await advance(RETRY_FIRST_MS);
    expect(c.m.state.at).toHaveLength(1);
    expect(c.m.state.at[0]! - from).toBeLessThanOrEqual(RETRY_FIRST_MS);
  });

  it.each(['poke', 'chat', 'resume', 'user'])('checks at once on a %s wake', async (reason) => {
    const c = await asleep();
    c.m.state.error = null;
    c.wake(reason);
    await settle();
    expect(c.events()).toEqual([READY]);
  });

  it('checks at once when the settings change, and not when they do not', async () => {
    const c = await asleep();
    c.m.state.error = null;
    c.change({});
    await settle();
    expect(c.m.state.at).toEqual([]);
    c.change({ ollamaModel: 'another:2b' });
    await settle();
    expect(c.events()).toEqual([READY]);
  });

  it('says so once when the reason changes', async () => {
    const c = await asleep();
    c.m.state.error = new Error('404 model "x" not found');
    await advance(RETRY_FIRST_MS + 10_000);
    expect(c.events()).toEqual([{ type: 'state', state: 'asleep', kind: 'model_missing' }]);
    expect(c.kinds()).toEqual(['model_unreachable', 'model_missing']);
  });
});

describe('a hosted provider', () => {
  const keyed = { provider: 'openai', openaiApiKey: 'sk-test-0123456789' } as const;
  const badKey = (): Error => Object.assign(new Error('401 Incorrect API key'), { status: 401 });

  it('is asleep without a key from the start, and wakes when one is saved', async () => {
    const c = core({ provider: 'openai' });
    await settle();
    c.take();
    c.runtime.warmUp();
    expect(c.take()).toEqual([{ type: 'state', state: 'asleep', kind: 'no_key' }]);
    c.wake('user');
    await advance(RETRY_MAX_MS);
    expect(c.events()).toEqual([]);
    expect(c.created()).toBe(0);
    c.change({ openaiApiKey: keyed.openaiApiKey });
    await settle();
    expect(c.events()).toEqual([READY]);
    expect(c.m.streams).toEqual([]);
  });

  it.each([
    ['a new key', (c: ReturnType<typeof core>) => c.change({ openaiApiKey: 'sk-test-another-one' })],
    ['"Wake her"', (c: ReturnType<typeof core>) => c.wake('user')],
  ])('stays asleep on a refused key until %s', async (_name, fix) => {
    const c = core(keyed);
    c.m.state.error = badKey();
    c.say();
    await settle();
    expect(c.take().at(-1)).toMatchObject({ state: 'asleep', kind: 'bad_key', accepted: false });
    c.wake('poke');
    c.say();
    await advance(5 * RETRY_MAX_MS);
    expect(c.take()).toEqual([{ type: 'state', state: 'asleep', kind: 'bad_key', accepted: false, from: 'desk' }]);
    fix(c);
    await settle();
    expect(c.events()).toEqual([READY]);
    // Never called but for the owner's message.
    expect(c.m.streams).toHaveLength(1);
  });

  it('is tried again by itself after the network was unreachable', async () => {
    const c = core(keyed);
    c.m.state.error = refused();
    c.say();
    await settle();
    c.take();
    await advance(RETRY_FIRST_MS);
    expect(c.events()).toEqual([READY]);
    expect(c.m.streams).toHaveLength(1);
  });
});

describe('a turn that ends with nothing to say', () => {
  it('is dazed when a skill call is written out twice, and she stays awake', async () => {
    const c = core();
    const written = '{"name":"save_note","arguments":{}}';
    c.m.state.reply = () => [textEvent(written)];
    c.say();
    await settle();
    expect(c.take()).toEqual([
      { type: 'user', text: 'hello', from: 'desk' },
      { type: 'start' },
      { type: 'state', state: 'dazed', kind: 'muddled' },
    ]);
    expect(c.diagnostics.list()[0]).toMatchObject({ kind: 'muddled', detail: written });
    c.m.state.reply = () => [textEvent('better')];
    c.say();
    await settle();
    expect(c.events().at(-1)).toEqual({ type: 'done', text: 'better', cancelled: false });
  });

  it('is dazed when the round trips run out', async () => {
    const c = core();
    c.m.state.reply = () => [toolCallEvent('save_note')];
    c.say();
    await settle();
    expect(c.events().at(-1)).toEqual({ type: 'state', state: 'dazed', kind: 'out_of_turns' });
    expect(c.events().some((e) => e.type === 'done' || e.type === 'delta')).toBe(false);
    expect(c.kinds()).toEqual(['out_of_turns']);
  });
});

describe('a full queue', () => {
  it('hands the extra message back as busy and keeps no diagnostic', async () => {
    const c = core();
    for (let i = 0; i <= MAX_QUEUED + 1; i++) c.say(`message ${i}`);
    expect(c.events().filter((e) => e.type === 'state'))
      .toEqual([{ type: 'state', state: 'busy', kind: 'busy', accepted: false, from: 'desk' }]);
    await settle();
    expect(c.events().filter((e) => e.type === 'done')).toHaveLength(MAX_QUEUED + 1);
    expect(c.kinds()).toEqual([]);
  });
});
