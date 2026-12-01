/**
 * One exchange, end to end, over real HTTP and the real core socket.
 *
 * Everything else stubs the client, which means the real provider, its stream framing and the
 * classifier's round trip are never actually exercised — and those are exactly where a port
 * that typechecks still fails to work. This stands up an Ollama-like server on
 * localhost, points the real `createProvider` at it, and sends the message the way the desktop
 * does: through core-link to a real loopback core (ADR 0002), not into a conversation in-process.
 *
 * It stays offline: the provider is this process, core is on loopback, both on ephemeral ports.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatEvent } from '../src/main/conversation.js';
import { createCoreLink } from '../src/main/core-link.js';
import { createRuntime } from '../src/core/runtime.js';
import { createCoreServer, type CoreServer } from '../src/core/server.js';
import { SENTIMENT_INSTRUCTIONS } from '../src/prompt/sentiment.js';
import { createEmotionStore } from '../src/core/stores/index.js';
import { createProvider } from '../src/agent/client.js';
import { ToolRegistry } from '../src/agent/tools.js';
import { DEFAULTS, type Settings } from '../src/shared/settings.js';

interface Request {
  model: string;
  stream: boolean;
  messages: Array<{ role: string; content: string }>;
}

const requests: Request[] = [];
let server: Server;
let baseUrl = '';

/** The reply the streaming endpoint gives, as the deltas a model would actually send. */
const DELTAS = ['She', ' is', ' outside.'];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const parsed = JSON.parse(body) as Request;
      requests.push(parsed);

      if (parsed.stream !== true) {
        // The classification call. One word, no streaming.
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: { role: 'assistant', content: 'kind' }, done: true }));
        return;
      }

      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const content of DELTAS) {
        res.write(`${JSON.stringify({ message: { role: 'assistant', content }, done: false })}\n`);
      }
      res.end(`${JSON.stringify({ done: true })}\n`);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const TOKEN = 'integration-token';

describe('one exchange over HTTP and the core socket', () => {
  it('classifies, prompts, streams the reply, and moves the relationship', async () => {
    const settings: Settings = { ...DEFAULTS, ollamaBaseUrl: baseUrl, ollamaModel: 'llama3.2:3b' };
    const dir = mkdtempSync(join(tmpdir(), 'navi-integration-'));
    const emotion = createEmotionStore(dir);
    const runtime = createRuntime({
      settings: () => settings,
      createProvider,
      registry: new ToolRegistry(),
      emotion,
      memory: { recall: () => ({ lines: [], used: [] }), used: () => {}, episode: () => {}, prefer: () => {} },
    });
    const core: CoreServer = await createCoreServer({ port: 0, token: TOKEN, onSurface: runtime.onSurface });

    const events: ChatEvent[] = [];
    let live = false;
    let resume = { lastSeq: 0, epoch: '' };
    const link = createCoreLink({
      url: `ws://127.0.0.1:${core.port}`,
      token: TOKEN,
      capabilities: [],
      onEvent: (frame) => events.push(frame.event as ChatEvent),
      onCall: () => {},
      onState: (state) => { live = state === 'live'; },
      store: { load: () => null, save: (point) => { resume = point; } },
    });

    try {
      const until = async (done: () => boolean): Promise<void> => {
        const deadline = Date.now() + 8000;
        while (!done()) {
          if (Date.now() > deadline) throw new Error(`timed out; events ${JSON.stringify(events)}`);
          await new Promise((r) => setTimeout(r, 20));
        }
      };
      await until(() => live);
      link.send('thank you, that helped a lot');
      await until(() => events.some((e) => e.type === 'done'));

      // Two calls: the mood reading, then the turn itself.
      expect(requests).toHaveLength(2);
      expect(requests[0]?.stream).toBe(false);
      expect(requests[0]?.messages[0]?.content).toBe(SENTIMENT_INSTRUCTIONS);
      expect(requests[1]?.stream).toBe(true);
      expect(requests[1]?.messages[0]?.content).toContain('You are Navi');

      // The reply reached the surface in pieces, in order, unmodified.
      expect(events.filter((e) => e.type === 'delta').map((e) => e.text)).toEqual(DELTAS);
      expect(events.at(-1)).toEqual({ type: 'done', text: 'She is outside.', cancelled: false });
      expect(resume.lastSeq).toBeGreaterThan(0);

      // And being thanked landed: +15, once, in core's own store.
      expect(emotion.load().loveScore).toBe(15);
    } finally {
      link.close();
      await core.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
