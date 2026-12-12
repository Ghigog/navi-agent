/**
 * Desktop tools routed by core (ADR 0002 § 5), over a real socket with a scripted model: the model
 * asks for look_at_screen, core sends a `call` to the surface that has the `screen` capability and
 * hands its `result` back to the model; with no such surface the model is told it is unavailable.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createProvider } from '../src/agent/client.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';
import { createRuntime } from '../src/core/runtime.js';
import { DESKTOP_TOOLS } from '../src/core/desktop-tools.js';
import { createCoreServer, type CoreServer } from '../src/core/server.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import type { CallFrame, CoreFrame, EventFrame } from '../src/shared/protocol.js';

const TOKEN = 'roundtrip-token';

let fake: Server;
let settings: Settings;
/** The tool message the model was handed back, per request that carried one. */
let toolMessages: string[] = [];

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const parsed = JSON.parse(body) as { stream?: boolean; messages: Array<{ role: string; content?: unknown }> };
      if (parsed.stream !== true) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: { role: 'assistant', content: 'neutral' }, done: true }));
        return;
      }
      const tool = parsed.messages.find((m) => m.role === 'tool');
      if (tool) toolMessages.push(String(tool.content));
      const message = tool
        ? { role: 'assistant', content: 'ok.' }
        : { role: 'assistant', content: '', tool_calls: [{ function: { name: 'look_at_screen', arguments: {} } }] };
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.end(`${JSON.stringify({ message, done: false })}\n${JSON.stringify({ done: true })}\n`);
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
  toolMessages = [];
});

async function startCore(): Promise<void> {
  dir = mkdtempSync(join(tmpdir(), 'navi-core-'));
  const registry = new ToolRegistry();
  const runtime = createRuntime({
    settings: () => settings,
    createProvider,
    registry,
    emotion: createEmotionStore(dir),
    memory: { snapshot: () => '', episode: () => {}, prefer: () => {} },
  });
  for (const { schema, needs } of DESKTOP_TOOLS) registry.register(runtime.routedTool(schema, needs));
  server = await createCoreServer({ port: 0, token: TOKEN, onSurface: runtime.onSurface });
}

async function connect(kind: 'desktop' | 'android', capabilities: string[]) {
  const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
  sockets.push(ws);
  const frames: CoreFrame[] = [];
  ws.on('message', (data) => frames.push(JSON.parse(data.toString()) as CoreFrame));
  await new Promise<void>((resolve) => ws.once('open', () => resolve()));
  ws.send(JSON.stringify({ t: 'hello', v: 1, token: TOKEN, surface: { id: kind, kind }, capabilities, lastSeq: 0, epoch: '' }));
  const until = async (done: () => boolean): Promise<void> => {
    const deadline = Date.now() + 8000;
    while (!done()) {
      if (Date.now() > deadline) throw new Error(`timed out; got ${JSON.stringify(frames)}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const events = (): EventFrame[] => frames.filter((f): f is EventFrame => f.t === 'event');
  const calls = (): CallFrame[] => frames.filter((f): f is CallFrame => f.t === 'call');
  return { ws, frames, until, events, calls };
}

describe('desktop tools routed by core', () => {
  it('round-trips a call: core -> desktop surface -> core -> model', async () => {
    await startCore();
    const desktop = await connect('desktop', ['screen']);
    desktop.ws.send(JSON.stringify({ t: 'send', text: 'what is on my screen?', context: { cursor: { x: 5, y: 6 } } }));

    await desktop.until(() => desktop.calls().length === 1);
    const call = desktop.calls()[0]!;
    expect(call).toMatchObject({ tool: 'look_at_screen', needs: 'screen', args: {}, context: { cursor: { x: 5, y: 6 } } });

    desktop.ws.send(JSON.stringify({ t: 'result', callId: call.callId, ok: true, data: { content: 'A terminal window.' } }));
    await desktop.until(() => desktop.events().some((f) => f.event.type === 'done'));

    expect(toolMessages).toEqual(['DONE.\nA terminal window.']);
    const tool = desktop.events().filter((f) => f.event.type === 'tool').map((f) => f.event);
    expect(tool).toEqual([
      { type: 'tool', name: 'look_at_screen', state: 'start' },
      { type: 'tool', name: 'look_at_screen', state: 'ok' },
    ]);
  });

  it('tells the model the tool is unavailable when no desktop is connected', async () => {
    await startCore();
    const phone = await connect('android', []);
    phone.ws.send(JSON.stringify({ t: 'send', text: 'what is on my screen?' }));

    await phone.until(() => phone.events().some((f) => f.event.type === 'done'));

    expect(phone.calls()).toEqual([]);
    expect(toolMessages).toHaveLength(1);
    expect(toolMessages[0]).toMatch(/look_at_screen is unavailable/);
    expect(phone.events().filter((f) => f.event.type === 'tool').map((f) => f.event)).toEqual([
      { type: 'tool', name: 'look_at_screen', state: 'start' },
      { type: 'tool', name: 'look_at_screen', state: 'fail' },
    ]);
  });
});

describe('what the desktops offer', () => {
  it('is known to core, and every change to it is told', async () => {
    dir = mkdtempSync(join(tmpdir(), 'navi-core-'));
    let told = 0;
    const runtime = createRuntime({
      settings: () => settings,
      createProvider,
      registry: new ToolRegistry(),
      emotion: createEmotionStore(dir),
      memory: { snapshot: () => '', episode: () => {}, prefer: () => {} },
      onCapabilities: () => { told++; },
    });
    server = await createCoreServer({ port: 0, token: TOKEN, onSurface: runtime.onSurface });
    expect(runtime.offers('mail')).toBe(false);

    const desktop = await connect('desktop', ['screen']);
    await desktop.until(() => told === 1);
    expect(runtime.offers('mail')).toBe(false);

    desktop.ws.send(JSON.stringify({ t: 'caps', capabilities: ['screen', 'mail'] }));
    await desktop.until(() => told === 2);
    expect(runtime.offers('mail')).toBe(true);

    desktop.ws.close();
    await desktop.until(() => told === 3);
    expect(runtime.offers('mail')).toBe(false);
  });
});
