/**
 * NAV-151 end to end: the headless core, bundled from src/core/main.ts and run as its own process
 * against a fake Ollama, warms on start with what its first real turn then sends.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { WebSocket } from 'ws';

interface Chat {
  messages: Array<{ role: string; content: string }>;
  tools: Array<{ function: { name: string } }>;
}

const chats: Chat[] = [];
let fake: Server;
let core: ChildProcess | undefined;
let socket: WebSocket | undefined;
let data = '';
let out = '';

const freePort = (): Promise<number> => new Promise((done) => {
  const s = createNetServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => done(port));
  });
});

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const parsed = JSON.parse(body) as Chat & { stream?: boolean };
      if (req.url === '/api/show') return void res.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
      if (parsed.stream === true) chats.push(parsed);
      res.end(`${JSON.stringify({ message: { role: 'assistant', content: 'hi' }, done: true })}\n`);
    });
  });
  await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
  data = mkdtempSync(join(tmpdir(), 'navi-warm-start-'));
  writeFileSync(join(data, 'settings.json'), JSON.stringify({
    ollamaBaseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`,
    systemPrompt: 'Call me Sam.',
  }));
  // Inside node_modules, so the bundle's external packages resolve.
  mkdirSync(resolve('node_modules/.cache'), { recursive: true });
  out = mkdtempSync(resolve('node_modules/.cache/navi-warm-start-'));
  await build({
    entryPoints: ['src/core/main.ts'], outfile: join(out, 'main.mjs'), bundle: true,
    platform: 'node', format: 'esm', packages: 'external', target: 'node20', logLevel: 'silent',
  });
});

afterAll(async () => {
  socket?.terminate();
  core?.kill('SIGKILL');
  await new Promise<void>((done) => fake.close(() => done()));
  for (const dir of [data, out]) if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('core on start', () => {
  it('sends one warm request carrying the system string and tools of its first turn', async () => {
    const port = await freePort();
    core = spawn(process.execPath, [join(out, 'main.mjs')], {
      env: { PATH: process.env.PATH, NAVI_CORE_TOKEN: 't', NAVI_CORE_PORT: String(port), NAVI_DATA_DIR: data },
      stdio: 'ignore',
    });
    await expect.poll(() => chats.length, { timeout: 8000 }).toBe(1);

    await expect.poll(() => new Promise<boolean>((done) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.once('open', () => { socket = ws; done(true); });
      ws.once('error', () => done(false));
    })).toBe(true);
    socket!.send(JSON.stringify({ t: 'hello', v: 1, token: 't', surface: { id: 'test', kind: 'android' }, capabilities: [], lastSeq: 0, epoch: '' }));
    socket!.send(JSON.stringify({ t: 'send', text: 'hello' }));
    await expect.poll(() => chats.length, { timeout: 8000 }).toBe(2);

    const [warmed, turn] = chats as [Chat, Chat];
    expect(warmed.messages).toEqual([turn.messages[0]]);
    expect(warmed.messages[0]!.content).toContain('Call me Sam.');
    expect(warmed.tools).toEqual(turn.tools);
    expect(warmed.tools.map((t) => t.function.name)).toContain('save_note');
  }, 20_000);
});
