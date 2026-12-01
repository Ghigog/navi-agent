import { afterEach, describe, expect, it } from 'vitest';
import { createProvider } from '../../src/agent/client.js';
import { run } from '../../src/agent/loop.js';
import { ToolRegistry, type Tool } from '../../src/agent/tools.js';
import { startFakeServer, type FakeServer, type Reply } from './fake-server.js';
import { baseSettings } from './shared-cases.js';

const captureTool: Tool = {
  schema: {
    name: 'capture_near_cursor',
    description: 'Take a cropped screenshot centred on the cursor.',
    parameters: { type: 'object', properties: { reason: { type: 'string', description: 'why' } }, required: ['reason'] },
  },
  run: async () => ({ content: 'captured.', imageBase64: 'AAAA', imageMime: 'image/png', cursorAnchored: true }),
};
const registry = (): ToolRegistry => {
  const r = new ToolRegistry();
  r.register(captureTool);
  return r;
};

/** A Messages SSE stream: `event:` + `data:` frames, as the real API sends them. */
const messagesSse = (events: Array<Record<string, unknown>>): Reply => ({
  raw: events.map((e) => `event: ${String(e['type'])}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
  contentType: 'text/event-stream',
});
const start = { type: 'message_start', message: { id: 'msg_1', role: 'assistant', content: [] } };
const stop = [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }];
const textStream = (...pieces: string[]): Reply =>
  messagesSse([
    start,
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...pieces.map((text) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })),
    { type: 'content_block_stop', index: 0 },
    ...stop,
  ]);
const toolStream = (fragments: string[]): Reply =>
  messagesSse([
    start,
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'capture_near_cursor', input: {} } },
    ...fragments.map((partial_json) => ({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json } })),
    { type: 'content_block_stop', index: 0 },
    ...stop,
  ]);

describe('the Anthropic provider through the agent loop', () => {
  let server: FakeServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });
  async function setup(script: Reply[]) {
    server = await startFakeServer(script);
    const provider = createProvider(baseSettings({ provider: 'anthropic', anthropicApiKey: 'sk-ant-fake' }), { baseUrl: server.url });
    return { provider, server };
  }

  it('streams text and posts to /v1/messages with its headers, system and max_tokens', async () => {
    const { provider, server } = await setup([textStream('Hel', 'lo')]);
    const seen: string[] = [];
    await run({
      provider,
      systemPrompt: 'be Navi',
      messages: [{ role: 'user', content: 'hi' }],
      registry: registry(),
      events: { onText: (d) => seen.push(d) },
    });

    expect(seen).toEqual(['Hel', 'lo']);
    const req = server.requests[0]!;
    expect(req.path).toBe('/v1/messages');
    expect(req.headers['x-api-key']).toBe('sk-ant-fake');
    expect(req.headers['anthropic-version']).toBe('2023-06-01');
    expect(req.body).toMatchObject({ system: 'be Navi', stream: true, model: 'claude-sonnet-5-5' });
    expect(req.body['max_tokens']).toBeGreaterThan(0);
    expect(req.body['messages']).toEqual([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]);
    expect(req.body['tools']).toEqual([
      { name: 'capture_near_cursor', description: captureTool.schema.description, input_schema: captureTool.schema.parameters },
    ]);
  });

  it('round-trips a split tool call and its image in one user message, tool_result first', async () => {
    const { provider, server } = await setup([toolStream(['{"rea', 'son":"what is here"}']), textStream('a terminal')]);
    const result = await run({
      provider,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'what is here?' }],
      registry: registry(),
    });

    expect(result.text).toBe('a terminal');
    const msgs = server.requests[1]!.body['messages'] as Array<Record<string, any>>;
    expect(msgs).toHaveLength(3);
    expect(msgs[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'capture_near_cursor', input: { reason: 'what is here' } }],
    });
    expect(msgs[2]?.['role']).toBe('user');
    const blocks = msgs[2]?.['content'] as Array<Record<string, any>>;
    expect(blocks[0]).toEqual({ type: 'tool_result', tool_use_id: 'toolu_1', content: 'DONE.\ncaptured.' });
    expect(blocks.find((b) => b['type'] === 'image')).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
    });
    expect(blocks.findIndex((b) => b['type'] === 'image')).toBeGreaterThan(0);
  });

  it('throws the API error message on a non-2xx response', async () => {
    const { provider } = await setup([
      { status: 401, raw: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) },
    ]);
    await expect(run({ provider, systemPrompt: 's', messages: [{ role: 'user', content: 'x' }], registry: registry() })).rejects.toThrow(
      'invalid x-api-key',
    );
  });

  it('throws the message of an SSE error event', async () => {
    const { provider } = await setup([messagesSse([start, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }])]);
    await expect(run({ provider, systemPrompt: 's', messages: [{ role: 'user', content: 'x' }], registry: registry() })).rejects.toThrow(
      'Overloaded',
    );
  });

  it('answers a non-streamed completion with the joined text blocks', async () => {
    const { provider, server } = await setup([
      { raw: JSON.stringify({ content: [{ type: 'text', text: 'ki' }, { type: 'text', text: 'nd' }] }) },
    ]);
    const reply = await provider.complete({ system: 's', user: 'u', model: 'tiny', temperature: 0, maxTokens: 12 });
    expect(reply).toBe('kind');
    expect(server.requests[0]!.body).toMatchObject({ model: 'tiny', stream: false, max_tokens: 12, system: 's' });
  });
});

describe('createProvider for Anthropic', () => {
  it('is remote, and says so', () => {
    expect(createProvider(baseSettings({ provider: 'anthropic', anthropicApiKey: 'k' }))).toMatchObject({ id: 'anthropic', remote: true });
  });
  it('refuses without a key, naming Anthropic', () => {
    expect(() => createProvider(baseSettings({ provider: 'anthropic' }))).toThrow('No Anthropic key is set');
  });
});
