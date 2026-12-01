/**
 * Warm-up (NAV-151) through core's runtime, with fake surfaces and a provider that has no network.
 * test/warm-start.test.ts runs the same thing through `npm run core`'s own entry point.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProvider, type Provider, type StreamRequest } from '../src/agent/client.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { keepAliveMs, warm, WARM_TIMEOUT_MS } from '../src/agent/warm.js';
import { createRuntime } from '../src/core/runtime.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import type { Surface } from '../src/core/server.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { isClose, parseSurfaceFrame, PROTOCOL_VERSION, type CoreFrame, type SurfaceFrame, type WireEvent } from '../src/shared/protocol.js';
import { fakeProvider, textEvent } from './fake-provider.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'navi-warm-')); });
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 10));

/** A fake model whose streams each wait to be released, so a test decides when they settle. */
function gated() {
  const releases: Array<(error?: Error) => void> = [];
  const model = fakeProvider({
    stream: () => {
      const gate = new Promise<void>((resolve, reject) => releases.push((e) => (e ? reject(e) : resolve())));
      return (async function* () {
        await gate;
        yield textEvent('hi');
      })();
    },
  });
  return { ...model, releases };
}

const tool = (name: string) => ({
  schema: { name, description: name, parameters: { type: 'object' as const, properties: {} } },
  run: async () => ({ content: 'ok' }),
});

function core(opts: { provider?: Provider; settings?: Partial<Settings>; create?: () => Provider } = {}) {
  let settings: Settings = { ...DEFAULTS, personality: 'dry', systemPrompt: 'Call me Sam.', ...opts.settings };
  let at = 1_000_000;
  const logs: string[] = [];
  const frames: CoreFrame[] = [];
  const registry = new ToolRegistry();
  registry.register(tool('save_note'));
  registry.register(tool('look_at_screen'));
  let created = 0;
  const model = opts.provider ?? fakeProvider().provider;
  const runtime = createRuntime({
    settings: () => settings,
    createProvider: () => { created++; return opts.create ? opts.create() : model; },
    registry,
    emotion: createEmotionStore(dir),
    now: () => at,
    log: (l) => logs.push(l),
    query: (name, args) => {
      if (name === 'model:settings' || name === 'presence:settings') settings = { ...settings, ...(args as Partial<Settings>) };
      return {};
    },
  });

  const connect = () => {
    let handle: (f: SurfaceFrame) => void = () => {};
    const surface: Surface = {
      hello: { t: 'hello', v: PROTOCOL_VERSION, token: '', surface: { id: 'desk', kind: 'desktop' }, capabilities: [], lastSeq: 0, epoch: '' },
      address: 'test',
      send: (f) => frames.push(f),
      close: () => {},
      onFrame: (h) => { handle = h; },
      onClose: () => {},
    };
    runtime.onSurface(surface);
    return (frame: SurfaceFrame) => handle(frame);
  };

  const events = (): WireEvent[] => frames.flatMap((f) => (f.t === 'event' ? [f.event] : []));
  /** The presence and turn events, in order, as short names. */
  const seen = (): string[] => events().flatMap((e) =>
    e.type === 'presence' ? [e.state] : e.type === 'user' || e.type === 'start' || e.type === 'done' ? [e.type] : []);

  return {
    runtime, registry, logs, frames, events, seen, connect,
    created: () => created,
    advance: (ms: number) => { at += ms; },
  };
}

const wake = (reason: string, id = 1): SurfaceFrame => ({ t: 'query', id, name: 'wake', args: { reason } });
const change = (patch: Partial<Settings>, name = 'model:settings'): SurfaceFrame => ({ t: 'query', id: 9, name, args: patch });

describe('warm', () => {
  it('sends one request of the prefix with a one-token limit and closes the stream at the first event', async () => {
    const requests: Array<StreamRequest & { maxTokens?: number }> = [];
    let closed = false;
    let pulled = 0;
    const { provider } = fakeProvider({
      stream: (req) => {
        requests.push(req);
        return (async function* () {
          try {
            for (;;) { pulled++; yield textEvent('a'); }
          } finally { closed = true; }
        })();
      },
    });
    const tools = [tool('save_note').schema];
    await expect(warm(provider, 'SYSTEM', tools)).resolves.toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ system: 'SYSTEM', messages: [], tools, maxTokens: 1 });
    expect(pulled).toBe(1);
    expect(closed).toBe(true);
  });

  it('never throws, and logs the failure once', async () => {
    const { provider } = fakeProvider({ stream: () => { throw new Error('fetch failed'); } });
    const logs: string[] = [];
    await expect(warm(provider, 's', [], { log: (l) => logs.push(l) })).resolves.toBe(false);
    expect(logs).toEqual(['navi: warm-up failed: fetch failed']);
  });

  it('reads ollamaKeepAlive durations', () => {
    expect(keepAliveMs('30m')).toBe(1_800_000);
    expect(keepAliveMs('1h30m')).toBe(5_400_000);
    expect(keepAliveMs('500ms')).toBe(500);
    expect(keepAliveMs('0')).toBe(0);
    expect(keepAliveMs('-1m')).toBe(Infinity);
  });
});

describe('core warm-up', () => {
  it('sends one request on start with the system string and tools a real turn sends', async () => {
    // A model that cannot see is offered the look tools too, since a look returns text (NAV-160).
    const model = fakeProvider({ acceptsImages: async () => false });
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    await tick();

    expect(model.streams).toHaveLength(1);
    expect(c.seen()).toEqual(['warming', 'ready']);

    send({ t: 'send', text: 'hi' });
    await tick();
    expect(model.streams).toHaveLength(2);
    const [warmed, turn] = model.streams;
    expect(warmed!.system).toBe(turn!.system);
    expect(warmed!.system).toContain('Call me Sam.');
    expect(warmed!.tools).toEqual(turn!.tools);
    expect(warmed!.tools).toEqual(['save_note', 'look_at_screen']);
    expect(warmed!.messages).toEqual([]);
  });

  it('sends the same system, tools and window to Ollama as a turn, and drops the stream', async () => {
    const chats: Array<{ messages: Array<{ role: string; content: string }>; tools: unknown; options: unknown; keep_alive: string }> = [];
    let cancelled = 0;
    const fetch = (async (url: unknown, init: { body: string }) => {
      if (String(url).endsWith('/api/show')) return new Response(JSON.stringify({ capabilities: ['completion'] }));
      const body = JSON.parse(init.body);
      if (body.stream !== true) return new Response(JSON.stringify({ message: { content: 'kind' }, done: true }));
      chats.push(body);
      const line = new TextEncoder().encode(`${JSON.stringify({ message: { content: 'h' }, done: false })}\n`);
      const warming = chats.length === 1;
      return new Response(new ReadableStream({
        start(s) {
          s.enqueue(line);
          // The warm-up's stream never ends on its own: only cancelling it finishes the request.
          if (!warming) { s.enqueue(new TextEncoder().encode(`${JSON.stringify({ done: true })}\n`)); s.close(); }
        },
        cancel() { cancelled++; },
      }));
    }) as typeof globalThis.fetch;
    const c = core({ create: () => createProvider({ ...DEFAULTS }, { fetch }) });
    const send = c.connect();
    c.runtime.warmUp();
    await tick();
    expect(chats).toHaveLength(1);
    expect(cancelled).toBe(1);

    send({ t: 'send', text: 'hi' });
    await vi.waitFor(() => expect(c.seen()).toContain('done'));
    expect(chats).toHaveLength(2);
    expect(chats[0]!.messages).toEqual([chats[1]!.messages[0]]);
    expect(chats[0]!.tools).toEqual(chats[1]!.tools);
    expect(chats[0]!.options).toEqual(chats[1]!.options);
    expect(chats[0]!.keep_alive).toBe(chats[1]!.keep_alive);
  });

  it.each(['openai', 'anthropic', 'groq'] as const)('never calls %s without a user message', async (provider) => {
    const model = fakeProvider();
    const c = core({ provider: model.provider, settings: { provider } });
    const send = c.connect();
    c.runtime.warmUp();
    send(wake('resume'));
    send(wake('chat'));
    send(change({ personality: 'loud' }));
    await tick();
    expect(model.streams).toEqual([]);
    expect(c.created()).toBe(0);
    expect(c.seen()).toEqual([]);
  });

  it('starts a turn after the warm-up settles, and the turn sends one request of its own', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    await tick();
    send({ t: 'send', text: 'hi' });
    await tick();
    expect(model.streams).toHaveLength(1);
    expect(c.seen()).toEqual(['warming', 'user']);

    model.releases[0]!();
    await tick();
    expect(model.streams).toHaveLength(2);
    expect(c.seen()).toEqual(['warming', 'user', 'ready', 'start']);
    model.releases[1]!();
    await tick();
    expect(model.streams).toHaveLength(2);
    expect(c.seen()).toEqual(['warming', 'user', 'ready', 'start', 'done']);
  });

  it('drops a turn cancelled while it waits, and lets the warm-up finish', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    send({ t: 'send', text: 'never mind' });
    await tick();
    send({ t: 'cancel' });
    await tick();
    expect(c.events()).toContainEqual({ type: 'done', text: '', cancelled: true });
    model.releases[0]!();
    await tick();
    expect(model.streams).toHaveLength(1);
    expect(c.seen()).toEqual(['warming', 'user', 'done', 'ready']);
  });

  it('logs a failed request once and still runs the waiting turn, which settles how she is', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    send({ t: 'send', text: 'hi' });
    await tick();
    model.releases[0]!(new Error('model not found'));
    await tick();
    expect(c.logs).toEqual(['navi: warm-up failed: model not found']);
    expect(c.seen()).toEqual(['warming', 'user', 'start']);
    expect(c.events().some((e) => e.type === 'state')).toBe(false);
    model.releases[1]!();
    await tick();
    expect(c.seen()).toEqual(['warming', 'user', 'start', 'done', 'ready']);
  });

  it('falls asleep and logs once when no provider can be made', async () => {
    const c = core({ create: () => { throw new Error('nope'); } });
    c.connect();
    c.runtime.warmUp();
    await tick();
    expect(c.seen()).toEqual(['warming']);
    expect(c.events().at(-1)).toEqual({ type: 'state', state: 'asleep', kind: 'unknown' });
    expect(c.logs).toEqual(['navi: warm-up failed: nope']);
  });

  it('gives up on a model that never answers', async () => {
    vi.useFakeTimers();
    const { provider } = fakeProvider({
      stream: (req) => (async function* () {
        await new Promise((_, reject) => req.signal!.addEventListener('abort', () => reject(req.signal!.reason)));
        yield textEvent('');
      })(),
    });
    const c = core({ provider });
    c.connect();
    c.runtime.warmUp();
    await vi.advanceTimersByTimeAsync(WARM_TIMEOUT_MS);
    expect(c.seen()).toEqual(['warming']);
    expect(c.events().at(-1)).toEqual({ type: 'state', state: 'asleep', kind: 'model_unreachable' });
    expect(c.logs).toEqual(['navi: warm-up failed: timed out']);
  });

  it('tells a surface that connects part-way through', async () => {
    const c = core({ provider: gated().provider });
    c.runtime.warmUp();
    c.connect();
    await tick();
    expect(c.seen()).toEqual(['warming']);
  });

  it('does not start a second warm-up for the same prefix while one is in flight', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    send(wake('resume'));
    send(wake('chat'));
    await tick();
    model.releases[0]!();
    await tick();
    expect(model.streams).toHaveLength(1);
  });
});

describe('warm-up after a settings change', () => {
  it.each([
    { personality: 'cheerful' },
    { systemPrompt: 'Be brief.' },
    { ollamaModel: 'another:2b' },
    { ollamaContext: 4096 },
  ])('warms again for %o', async (patch) => {
    const model = fakeProvider();
    const c = core({ provider: model.provider });
    const send = c.connect();
    send(change(patch));
    await tick();
    expect(model.streams).toHaveLength(1);
  });

  it('warms when the provider changes to a local one', async () => {
    const model = fakeProvider();
    const c = core({ provider: model.provider, settings: { provider: 'openai' } });
    const send = c.connect();
    send(change({ provider: 'ollama' }));
    await tick();
    expect(model.streams).toHaveLength(1);
  });

  it('stays quiet when nothing it depends on changed', async () => {
    const model = fakeProvider();
    const c = core({ provider: model.provider });
    const send = c.connect();
    send(change({ personality: 'dry', sentimentModel: 'tiny', openaiModel: 'x' }));
    send(change({ ambientPaused: true }, 'presence:settings'));
    await tick();
    expect(model.streams).toEqual([]);
  });

  it('follows a warm-up in flight with one for the new prefix', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    send(change({ personality: 'cheerful' }));
    await tick();
    expect(model.streams).toHaveLength(1);
    model.releases[0]!();
    await tick();
    expect(model.streams).toHaveLength(2);
    expect(c.seen()).toEqual(['warming', 'ready', 'warming']);
    model.releases[1]!();
  });

  it('does not make a waiting turn wait for the one that has not started, which the turn makes needless', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    send(change({ personality: 'cheerful' }));
    send({ t: 'send', text: 'hi' });
    await tick();
    model.releases[0]!();
    await tick();
    expect(model.streams).toHaveLength(2);
    expect(model.streams[1]!.messages).toHaveLength(1);
    model.releases[1]!();
    await tick();
    expect(model.streams).toHaveLength(2);
  });

  it('warms after a turn that was running on the old prefix', async () => {
    const model = gated();
    const c = core({ provider: model.provider });
    const send = c.connect();
    send({ t: 'send', text: 'hi' });
    await tick();
    send(change({ personality: 'cheerful' }));
    send(wake('resume'));
    await tick();
    expect(model.streams).toHaveLength(1);
    model.releases[0]!();
    await tick();
    expect(model.streams).toHaveLength(2);
    expect(model.streams[1]!.messages).toEqual([]);
    model.releases[1]!();
  });
});

describe('wake', () => {
  it('warms on resume, however recently she was used', async () => {
    const model = fakeProvider();
    const c = core({ provider: model.provider });
    const send = c.connect();
    c.runtime.warmUp();
    await tick();
    send(wake('resume', 4));
    await tick();
    expect(model.streams).toHaveLength(2);
    expect(c.frames).toContainEqual({ t: 'reply', id: 4, ok: true });
  });

  it('warms on chat open only after more than ollamaKeepAlive idle', async () => {
    const model = fakeProvider();
    const c = core({ provider: model.provider, settings: { ollamaKeepAlive: '10m' } });
    const send = c.connect();
    c.runtime.warmUp();
    await tick();
    c.advance(10 * 60_000);
    send(wake('chat'));
    await tick();
    expect(model.streams).toHaveLength(1);
    c.advance(1);
    send(wake('chat'));
    await tick();
    expect(model.streams).toHaveLength(2);
  });

  it('counts a turn as use', async () => {
    const model = fakeProvider();
    const c = core({ provider: model.provider, settings: { ollamaKeepAlive: '10m' } });
    const send = c.connect();
    send({ t: 'send', text: 'hi' });
    await tick();
    send(wake('chat'));
    await tick();
    expect(model.streams).toHaveLength(1);
  });

  it('refuses a wake with no known reason', async () => {
    const model = fakeProvider();
    const c = core({ provider: model.provider });
    const send = c.connect();
    send(wake('lunch', 5));
    await tick();
    expect(c.frames).toContainEqual({ t: 'reply', id: 5, ok: false, reason: 'wake needs a reason of resume, chat, poke or user.' });
    expect(model.streams).toEqual([]);
  });

  it('is a query the protocol accepts', () => {
    const parsed = parseSurfaceFrame(JSON.stringify(wake('resume')));
    expect(isClose(parsed)).toBe(false);
    expect(parsed).toEqual(wake('resume'));
  });
});
