import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createProvider, type StreamEvent, type StreamRequest } from '../../src/agent/client.js';
import { baseSettings } from './shared-cases.js';
import { startFakeServer, type Reply } from './fake-server.js';
import { run } from '../../src/agent/loop.js';
import { ToolRegistry, type Tool } from '../../src/agent/tools.js';
import type { Settings } from '../../src/shared/settings.js';

const line = (chunk: unknown): string => `${JSON.stringify(chunk)}\n`;
const said = (content: string) => ({ message: { role: 'assistant', content }, done: false });
const called = (...calls: Array<{ id?: string; name: string; arguments: unknown }>) => ({
  message: {
    role: 'assistant',
    content: '',
    tool_calls: calls.map(({ id, ...fn }) => ({ ...(id ? { id } : {}), function: fn })),
  },
  done: false,
});
const DONE = { message: { role: 'assistant', content: '' }, done: true };

const ndjson = (...chunks: unknown[]): Reply => ({ raw: chunks.map(line).join(''), contentType: 'application/x-ndjson' });

const settingsFor = (over: Partial<Settings> = {}): Settings =>
  baseSettings({ provider: 'ollama', ollamaModel: 'llama3.2:3b', ...over });

/** A provider whose `fetch` is scripted: it records each request and replies with `body`. */
function injected(body: string | ReadableStream<Uint8Array>, over: Partial<Settings> = {}, status = 200) {
  const requests: Array<{ url: string; body: Record<string, any> }> = [];
  const provider = createProvider(settingsFor(over), {
    fetch: (async (input, init) => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, any> });
      return new Response(body, { status });
    }) as typeof fetch,
  });
  return { provider, requests };
}

/** The body in pieces of `size` bytes, so lines and multi-byte characters arrive cut in half. */
function inPieces(text: string, size: number): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(at, (at += size)));
    },
  });
}

const request: StreamRequest = { system: 'sys', messages: [{ role: 'user', content: 'hello' }], tools: [] };

async function collect(events: AsyncIterable<StreamEvent>, into: StreamEvent[] = []): Promise<StreamEvent[]> {
  for await (const ev of events) into.push(ev);
  return into;
}

describe('Ollama requests', () => {
  it('sends num_ctx, keep_alive and think: false when streaming', async () => {
    const { provider, requests } = injected(line(DONE));
    await collect(provider.stream(request));

    expect(requests[0]!.url).toBe('http://localhost:11434/api/chat');
    expect(requests[0]!.body).toEqual({
      model: 'llama3.2:3b',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hello' },
      ],
      stream: true,
      think: false,
      keep_alive: '30m',
      options: { num_ctx: 8192 },
    });
  });

  it('sends them on a completion too, from the settings, and returns the reply text', async () => {
    const { provider, requests } = injected(JSON.stringify({ message: { role: 'assistant', content: 'kind' }, done: true }), {
      ollamaContext: 16384,
      ollamaKeepAlive: '-1m',
    });
    const reply = await provider.complete({ system: 's', user: 'u', model: 'tiny', temperature: 0, maxTokens: 12 });

    expect(reply).toBe('kind');
    expect(requests[0]!.body).toMatchObject({
      model: 'tiny',
      stream: false,
      think: false,
      keep_alive: '-1m',
      options: { num_ctx: 16384, temperature: 0, num_predict: 12 },
    });
  });

  it('weighs a completion: asks for logprobs and returns each token\'s candidates as probabilities', async () => {
    const { provider, requests } = injected(
      JSON.stringify({
        message: { role: 'assistant', content: 'yes' },
        done: true,
        logprobs: [{ token: 'yes', logprob: Math.log(0.8), top_logprobs: [{ token: 'yes', logprob: Math.log(0.8) }, { token: 'no', logprob: Math.log(0.2) }] }],
      }),
    );
    const weighed = await provider.weigh!({ system: 's', user: 'u', temperature: 0, maxTokens: 6 });
    expect(requests[0]!.body).toMatchObject({ logprobs: true, top_logprobs: 10, stream: false });
    expect(weighed.text).toBe('yes');
    expect(weighed.tokens[0]!.map((t) => t.token)).toEqual(['yes', 'no']);
    expect(weighed.tokens[0]![0]!.p).toBeCloseTo(0.8);
  });

  it('weighs to no candidates when Ollama sends no logprobs, and does not ask for them on a plain completion', async () => {
    const { provider, requests } = injected(JSON.stringify({ message: { role: 'assistant', content: 'yes' }, done: true }));
    expect((await provider.weigh!({ system: 's', user: 'u', temperature: 0, maxTokens: 6 })).tokens).toEqual([]);
    await provider.complete({ system: 's', user: 'u', temperature: 0, maxTokens: 6 });
    expect(requests[1]!.body.logprobs).toBeUndefined();
  });

  it('offers tools in function form', async () => {
    const schema = { name: 'look', description: 'Look.', parameters: { type: 'object' as const, properties: {}, required: [] } };
    const { provider, requests } = injected(line(DONE));
    await collect(provider.stream({ ...request, tools: [schema] }));

    expect(requests[0]!.body['tools']).toEqual([{ type: 'function', function: schema }]);
  });

  it('maps tool calls to object arguments and names each result after its call', async () => {
    const { provider, requests } = injected(line(DONE));
    await collect(
      provider.stream({
        ...request,
        messages: [
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'a', type: 'function', function: { name: 'look', arguments: '{"reason":"x"}' } },
              { id: 'b', type: 'function', function: { name: 'note', arguments: 'not json' } },
            ],
          },
          { role: 'tool', tool_call_id: 'b', content: 'unreadable' },
          { role: 'tool', tool_call_id: 'a', content: 'seen' },
        ],
      }),
    );

    expect(requests[0]!.body['messages'].slice(1)).toEqual([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { function: { name: 'look', arguments: { reason: 'x' } } },
          { function: { name: 'note', arguments: {} } },
        ],
      },
      { role: 'tool', content: 'unreadable', tool_name: 'note' },
      { role: 'tool', content: 'seen', tool_name: 'look' },
    ]);
  });

  it('sends an image as bare base64 in images, with no data: prefix', async () => {
    const { provider, requests } = injected(line(DONE));
    await collect(
      provider.stream({
        ...request,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'what is this?' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } },
              { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,REVG' } },
            ],
          },
        ],
      }),
    );

    expect(requests[0]!.body['messages'][1]).toEqual({ role: 'user', content: 'what is this?', images: ['QUJD', 'REVG'] });
    expect(JSON.stringify(requests[0]!.body)).not.toContain('data:');
  });
});

describe('Ollama stream', () => {
  const script =
    line(said('Hé')) +
    line(said('llo ✨')) +
    line(called({ name: 'look', arguments: { reason: 'why' } }, { id: 'ollama_1', name: 'note', arguments: {} })) +
    line(called({ name: 'look', arguments: { reason: 'again' } })) +
    JSON.stringify(DONE); // No newline after the last line.

  it.each([1, 7, 100_000])('yields text in order, then one whole event per tool call (%i-byte pieces)', async (size) => {
    const { provider } = injected(inPieces(script, size));
    const events = await collect(provider.stream(request));

    expect(events).toEqual([
      { type: 'text', text: 'Hé' },
      { type: 'text', text: 'llo ✨' },
      { type: 'tool_call', index: 0, id: expect.any(String), name: 'look', argsDelta: '{"reason":"why"}' },
      { type: 'tool_call', index: 1, id: 'ollama_1', name: 'note', argsDelta: '{}' },
      { type: 'tool_call', index: 2, id: expect.any(String), name: 'look', argsDelta: '{"reason":"again"}' },
    ]);
    const ids = events.flatMap((e) => (e.type === 'tool_call' ? [e.id] : []));
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain('');
  });

  it('hands onStats the final chunk counters, once', async () => {
    const { provider } = injected(
      line(said('hi')) +
        line({ ...DONE, total_duration: 9, load_duration: 4, prompt_eval_count: 1640, prompt_eval_duration: 240, eval_count: 12 }),
    );
    const seen: unknown[] = [];
    await collect(provider.stream({ ...request, onStats: (s) => seen.push(s) }));

    expect(seen).toEqual([{ promptEvalCount: 1640, promptEvalDuration: 240, loadDuration: 4, evalCount: 12 }]);
  });

  it('leaves out a counter Ollama did not send', async () => {
    const { provider } = injected(line({ ...DONE, eval_count: 3 }));
    const seen: unknown[] = [];
    await collect(provider.stream({ ...request, onStats: (s) => seen.push(s) }));

    expect(seen).toEqual([{ evalCount: 3 }]);
  });

  it('rejects on a mid-stream error line with its message, after the text before it', async () => {
    const { provider } = injected(line(said('hi')) + line({ error: 'model runner has unexpectedly stopped' }));
    const seen: StreamEvent[] = [];

    await expect(collect(provider.stream(request), seen)).rejects.toThrow('model runner has unexpectedly stopped');
    expect(seen).toEqual([{ type: 'text', text: 'hi' }]);
  });

  it.each([
    ['a JSON error body', JSON.stringify({ error: "model 'nope' not found" }), "404 model 'nope' not found"],
    ['a plain body', 'page not found', '404 page not found'],
  ])('rejects a non-200 with Ollama text from %s', async (_label, body, message) => {
    await expect(collect(injected(body, {}, 404).provider.stream(request))).rejects.toThrow(message);
    await expect(
      injected(body, {}, 404).provider.complete({ system: 's', user: 'u', temperature: 0, maxTokens: 1 }),
    ).rejects.toThrow(message);
  });

  /** A real server that sends one line and then says nothing, as a model stuck mid-reply would. */
  async function stalled(test: (url: string) => Promise<void>): Promise<void> {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(line(said('thinking')));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      await test(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it('rejects promptly when aborted mid-reply', async () => {
    await stalled(async (url) => {
      const provider = createProvider(settingsFor({ ollamaBaseUrl: url }));
      const controller = new AbortController();
      const reading = (async () => {
        for await (const _ of provider.stream({ ...request, signal: controller.signal })) controller.abort();
      })();

      await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    });
  }, 2000);

  it('rejects promptly when the signal is already aborted', async () => {
    await stalled(async (url) => {
      const provider = createProvider(settingsFor({ ollamaBaseUrl: url }));

      await expect(collect(provider.stream({ ...request, signal: AbortSignal.abort() }))).rejects.toMatchObject({
        name: 'AbortError',
      });
    });
  }, 2000);
});

describe('the Ollama provider through the agent loop', () => {
  const captureTool: Tool = {
    schema: { name: 'look_near_cursor', description: 'Crop.', parameters: { type: 'object', properties: {}, required: [] } },
    run: async () => ({ content: 'captured.', imageBase64: 'AAAA', imageMime: 'image/png', cursorAnchored: true }),
  };

  it('round-trips a tool call, its image and a re-rendered system prompt', async () => {
    const server = await startFakeServer([
      ndjson(called({ name: 'look_near_cursor', arguments: { reason: 'here' } }), DONE),
      // The loop asks whether the model can see only once there is an image to send (NAV-160).
      { raw: JSON.stringify({ capabilities: ['completion', 'vision'] }) },
      ndjson(said('a '), said('terminal'), DONE),
    ]);
    try {
      // A trailing slash on the base URL is ignored.
      const provider = createProvider(settingsFor({ ollamaBaseUrl: `${server.url}/` }));
      expect(provider).toMatchObject({ id: 'ollama', remote: false });
      const registry = new ToolRegistry();
      registry.register(captureTool);
      const result = await run({
        provider,
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'what is here?' }],
        registry,
      });

      expect(result).toMatchObject({ text: 'a terminal', exhausted: false });
      expect(server.requests.map((r) => r.path)).toEqual(['/api/chat', '/api/show', '/api/chat']);
      expect(server.requests[2]!.body['messages']).toEqual([
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'what is here?' },
        { role: 'assistant', content: '', tool_calls: [{ function: { name: 'look_near_cursor', arguments: { reason: 'here' } } }] },
        { role: 'tool', content: 'DONE.\ncaptured.', tool_name: 'look_near_cursor' },
        { role: 'user', content: expect.stringContaining('Screen capture from look_near_cursor'), images: ['AAAA'] },
      ]);
    } finally {
      await server.close();
    }
  });
});

describe('Ollama acceptsImages', () => {
  const ask = async (reply: Reply) => {
    const server = await startFakeServer([reply]);
    try {
      const provider = createProvider(settingsFor({ ollamaBaseUrl: server.url }));
      const answer = await provider.acceptsImages!();
      await provider.acceptsImages!();
      return { answer, requests: server.requests };
    } finally {
      await server.close();
    }
  };
  const show = (body: unknown) => ({ raw: JSON.stringify(body), contentType: 'application/json' });

  it('is false for a model whose capabilities lack vision, asking once', async () => {
    const { answer, requests } = await ask(show({ capabilities: ['completion'] }));
    expect(answer).toBe(false);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/api/show', body: { model: 'llama3.2:3b' } });
  });

  it('is true when capabilities include vision', async () => {
    expect((await ask(show({ capabilities: ['completion', 'vision'] }))).answer).toBe(true);
  });

  it('is true when Ollama reports no capabilities (older versions)', async () => {
    expect((await ask(show({ details: {} }))).answer).toBe(true);
  });

  it('is false when the request fails', async () => {
    expect((await ask({ raw: 'nope', status: 500 })).answer).toBe(false);
  });
});
