/**
 * navi-core's runtime over a real socket: a fake surface says hello with the token, sends a
 * message, and receives the same ChatEvent stream conversation.ts produces directly, against the
 * fake Ollama server of test/integration.test.ts.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createConversation, type ChatEvent } from '../src/main/conversation.js';
import { createProvider } from '../src/agent/client.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { NEW_NAVI } from '../src/shared/emotion.js';
import { MAX_QUEUED, createRuntime } from '../src/core/runtime.js';
import { createCoreServer, type CoreServer } from '../src/core/server.js';
import { createEmotionStore, createMemoryStore, createNotesStore } from '../src/core/stores/index.js';
import { createQueries } from '../src/core/queries.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { PROTOCOL_VERSION, type CoreFrame, type EventFrame } from '../src/shared/protocol.js';

const TOKEN = 'integration-token';
const DELTAS = ['She', ' is', ' outside.'];
const MESSAGE = 'thank you, that helped a lot';

let fake: Server;
let settings: Settings;
let replyDelayMs = 0;
/** Streamed requests the fake model received, and whether it should ask for look_at_screen. */
let requests: Array<{ messages: Array<{ role: string; content?: unknown }> }> = [];
let callLookAtScreen = false;

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const parsed = JSON.parse(body) as { stream?: boolean; messages: Array<{ role: string; content?: unknown }> };
      if (parsed.stream !== true) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: { role: 'assistant', content: 'kind' }, done: true }));
        return;
      }
      requests.push(parsed);
      if (callLookAtScreen && !parsed.messages.some((m) => m.role === 'tool')) {
        const call = { role: 'assistant', content: '', tool_calls: [{ function: { name: 'look_at_screen', arguments: {} } }] };
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        res.end(`${JSON.stringify({ message: call, done: false })}\n${JSON.stringify({ done: true })}\n`);
        return;
      }
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        for (const content of DELTAS) res.write(`${JSON.stringify({ message: { role: 'assistant', content }, done: false })}\n`);
        res.end(`${JSON.stringify({ done: true })}\n`);
      }, replyDelayMs);
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  settings = { ...DEFAULTS, ollamaBaseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, ollamaModel: 'llama3.2:3b' };
});
afterAll(() => new Promise<void>((resolve) => fake.close(() => resolve())));

let dir = '';
let server: CoreServer | undefined;
let sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets) s.terminate();
  sockets = [];
  await server?.close();
  server = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
  replyDelayMs = 0;
  requests = [];
  callLookAtScreen = false;
});

/** The ChatEvents conversation.ts emits for one message, with a fresh, neutral state. */
async function directStream(): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  const store = createEmotionStore(mkdtempSync(join(tmpdir(), 'navi-direct-')));
  const conversation = createConversation({
    settings: () => settings, createProvider, registry: new ToolRegistry(), emotion: store, emit: (e) => events.push(e),
  });
  await conversation.send(MESSAGE);
  return events;
}

/** Core's runtime and socket on a temp data dir; `seed` writes files into it before the stores read them. */
async function startCore(seed?: (dir: string) => void): Promise<{ emotion: ReturnType<typeof createEmotionStore>; runtime: ReturnType<typeof createRuntime> }> {
  dir = mkdtempSync(join(tmpdir(), 'navi-core-'));
  seed?.(dir);
  const emotion = createEmotionStore(dir);
  const registry = new ToolRegistry();
  const runtime = createRuntime({
    settings: () => settings,
    createProvider,
    registry,
    emotion,
    query: createQueries({ memory: createMemoryStore(dir), notes: createNotesStore(dir), emotion }),
    memory: { snapshot: () => '', episode: () => {}, prefer: () => {} },
  });
  for (const { schema, needs } of DESKTOP_TOOLS) registry.register(runtime.routedTool(schema, needs));
  server = await createCoreServer({ port: 0, token: TOKEN, onSurface: runtime.onSurface });
  return { emotion, runtime };
}

/** A fake surface: connects, says hello, and collects every frame it is sent. */
async function connect(id = 'phone', kind = 'android', v = PROTOCOL_VERSION) {
  const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
  sockets.push(ws);
  const frames: CoreFrame[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (data) => {
    frames.push(JSON.parse(data.toString()) as CoreFrame);
    for (const w of waiters.splice(0)) w();
  });
  await new Promise<void>((resolve) => ws.once('open', () => resolve()));
  ws.send(JSON.stringify({ t: 'hello', v, token: TOKEN, surface: { id, kind }, capabilities: [], lastSeq: 0, epoch: '' }));

  const events = (): EventFrame[] => frames.filter((f): f is EventFrame => f.t === 'event');
  const until = async (done: () => boolean): Promise<void> => {
    const deadline = Date.now() + 8000;
    while (!done()) {
      if (Date.now() > deadline) throw new Error(`timed out; got ${JSON.stringify(frames)}`);
      await new Promise<void>((resolve) => { waiters.push(resolve); setTimeout(resolve, 50); });
    }
  };
  return { ws, frames, events, until, send: (text: string, images?: Array<{ mime: string; data: string }>) => ws.send(JSON.stringify({ t: 'send', text, ...(images ? { images } : {}) })) };
}

describe('navi-core runtime over a socket', () => {
  it('lists what is connected, and forgets what leaves', async () => {
    const { runtime } = await startCore();
    const phone = await connect('my-phone', 'android');
    await phone.until(() => runtime.connected().length === 1);
    expect(runtime.connected()).toEqual([expect.objectContaining({ kind: 'android', id: 'my-phone', address: expect.stringContaining('127.0.0.1') })]);
    phone.ws.close();
    await phone.until(() => runtime.connected().length === 0);
    expect(runtime.connected()).toEqual([]);
  });

  it('streams the same ChatEvents as a direct turn, in frames with increasing seq', async () => {
    const direct = await directStream();
    await startCore();
    const surface = await connect();
    // describeState: provider and mood, announced on connect.
    await surface.until(() => surface.events().length >= 2);
    const before = surface.events().length;

    surface.send(MESSAGE);
    await surface.until(() => surface.events().some((f) => f.event.type === 'done'));
    const turn = surface.events().slice(before);

    expect(turn[0]?.event).toEqual({ type: 'user', text: MESSAGE, from: 'phone' });
    expect(turn.slice(1).map((f) => f.event)).toEqual(direct);
    const seqs = surface.events().map((f) => f.seq);
    expect(seqs.every((s, i) => i === 0 || s > seqs[i - 1]!)).toBe(true);

    const state = JSON.parse(readFileSync(join(dir, 'emotion.json'), 'utf8')) as { loveScore: number };
    expect(state.loveScore).not.toBe(NEW_NAVI.loveScore);
  });

  it('shows the stored mood on connect and saves the updated state', async () => {
    const { emotion } = await startCore((d) => writeFileSync(join(d, 'emotion.json'), JSON.stringify({ ...NEW_NAVI, loveScore: 400 })));
    const surface = await connect();
    await surface.until(() => surface.events().some((f) => f.event.type === 'emotion'));
    const first = surface.events().find((f) => f.event.type === 'emotion')!.event;
    expect(first).toEqual(expect.objectContaining({ emotion: emotion.load().emotion, relationship: emotion.load().relationshipLevel }));

    surface.send(MESSAGE);
    await surface.until(() => surface.events().some((f) => f.event.type === 'done'));
    const saved = JSON.parse(readFileSync(join(dir, 'emotion.json'), 'utf8')) as { loveScore: number };
    expect(saved.loveScore).toBeGreaterThan(400);
  });

  it('tells every surface a fifth send was not taken, and runs the queue in order', async () => {
    replyDelayMs = 150;
    await startCore();
    const a = await connect('a');
    const b = await connect('b');
    await a.until(() => a.events().length >= 2);

    for (let i = 0; i <= MAX_QUEUED + 1; i++) a.send(`message ${i}`);
    await b.until(() => b.events().some((f) => f.event.type === 'state'));
    const busy = b.events().find((f) => f.event.type === 'state')!.event;
    expect(busy).toEqual({ type: 'state', state: 'busy', kind: 'busy', accepted: false, from: 'a' });

    await a.until(() => a.events().filter((f) => f.event.type === 'done').length === MAX_QUEUED + 1);
    const users = a.events().flatMap((f) => (f.event.type === 'user' ? [f.event.text] : []));
    expect(users).toEqual(['message 0', 'message 1', 'message 2', 'message 3']);
  });

  it('sends a surface of the previous version an empty error where a current one gets the state', async () => {
    replyDelayMs = 150;
    await startCore();
    const old = await connect('old', 'android', 1);
    const current = await connect('new');
    await current.until(() => current.events().length >= 2);

    for (let i = 0; i <= MAX_QUEUED + 1; i++) current.send(`message ${i}`);
    await old.until(() => old.events().some((f) => f.event.type === 'error'));
    await current.until(() => current.events().some((f) => f.event.type === 'state'));
    const sent = old.events().find((f) => f.event.type === 'error')!;
    expect(sent.event).toEqual({ type: 'error', message: '' });
    expect(old.events().some((f) => f.event.type === 'state')).toBe(false);
    // The same event under the same seq: neither sees a gap.
    expect(current.events().find((f) => f.event.type === 'state')!.seq).toBe(sent.seq);
    await current.until(() => current.events().filter((f) => f.event.type === 'done').length === MAX_QUEUED + 1);
  });

  it('answers a query with core\'s own data, and a failed reply for one it does not know', async () => {
    await startCore();
    const surface = await connect();
    await surface.until(() => surface.events().length >= 2);

    surface.ws.send(JSON.stringify({ t: 'query', id: 7, name: 'memory:remember', args: 'she likes tea' }));
    surface.ws.send(JSON.stringify({ t: 'query', id: 8, name: 'emotion:get' }));
    surface.ws.send(JSON.stringify({ t: 'query', id: 9, name: 'nope' }));
    const replies = () => surface.frames.filter((f): f is Extract<CoreFrame, { t: 'reply' }> => f.t === 'reply');
    await surface.until(() => replies().length === 3);

    const byId = (id: number) => replies().find((r) => r.id === id)!;
    expect(JSON.stringify(byId(7).data)).toContain('she likes tea');
    expect(byId(8)).toMatchObject({ ok: true, data: { loveScore: NEW_NAVI.loveScore } });
    expect(byId(9)).toMatchObject({ ok: false });
  });

  it('asks a surface to approve an action and takes its answer; with no surface the answer is no', async () => {
    const { runtime } = await startCore();
    const action = { name: 'gmail__send', server: 'gmail', args: {} };
    const decision = { tier: 'confirm', reason: 'sends mail' } as unknown as Parameters<typeof runtime.confirm>[1];
    expect(await runtime.confirm(action, decision)).toBe(false);

    const surface = await connect();
    await surface.until(() => surface.frames.some((f) => f.t === 'hello_ok'));
    const asked = runtime.confirm(action, decision);
    await surface.until(() => surface.events().some((f) => f.event.type === 'confirm'));
    const ask = surface.events().find((f) => f.event.type === 'confirm')!.event as { id: number; app: string };
    expect(ask.app).toBe('gmail');
    surface.ws.send(JSON.stringify({ t: 'answer', id: ask.id, yes: true }));
    expect(await asked).toBe(true);
    await surface.until(() => surface.events().some((f) => f.event.type === 'confirmClosed'));
  });

  it('hands an image sent with a message to the model as bare base64', async () => {
    await startCore();
    const surface = await connect();
    surface.send('what is this?', [{ mime: 'image/jpeg', data: 'QUJD' }]);
    await surface.until(() => surface.events().some((f) => f.event.type === 'done'));
    const last = requests[0]!.messages.filter((m) => m.role === 'user').at(-1)!;
    // Native Ollama shape (NAV-146), with the per-turn context block (NAV-147) on the front of the text.
    expect({ ...last, content: String(last.content).replace(/^\(RIGHT_NOW: [\s\S]*? :RIGHT_NOW\)\n\n/, '') })
      .toEqual({ role: 'user', content: 'what is this?', images: ['QUJD'] });
  });

  it('runs a turn for an image with no text', async () => {
    await startCore();
    const surface = await connect();
    surface.send('', [{ mime: 'image/png', data: 'QUJD' }]);
    await surface.until(() => surface.events().some((f) => f.event.type === 'done'));
    expect(requests.length).toBeGreaterThan(0);
  });

  it('says the desktop is not connected when a routed tool has no desktop', async () => {
    callLookAtScreen = true;
    await startCore();
    const surface = await connect();
    surface.send('what is on my screen?');
    await surface.until(() => surface.events().some((f) => f.event.type === 'done'));
    const tool = requests.flatMap((r) => r.messages).find((m) => m.role === 'tool');
    expect(String(tool?.content)).toMatch(/^FAILED: look_at_screen is unavailable: the desktop isn't connected, so nothing was done\./);
    expect(surface.frames.some((f) => f.t === 'call')).toBe(false);
    expect(surface.events().filter((f) => f.event.type === 'tool').map((f) => f.event)).toEqual([
      { type: 'tool', name: 'look_at_screen', state: 'start' },
      { type: 'tool', name: 'look_at_screen', state: 'fail' },
    ]);
  });

  it('reports desktopActive while a desktop surface is connected', async () => {
    const { runtime } = await startCore();
    expect(runtime.desktopActive()).toBe(false);
    const phone = await connect('phone');
    await phone.until(() => phone.frames.some((f) => f.t === 'hello_ok'));
    expect(runtime.desktopActive()).toBe(false);
    const desktop = await connect('pc', 'desktop');
    await desktop.until(() => desktop.frames.some((f) => f.t === 'hello_ok'));
    expect(runtime.desktopActive()).toBe(true);
    desktop.ws.close();
    await phone.until(() => !runtime.desktopActive());
  });
});
