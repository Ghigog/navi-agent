import { afterEach, describe, expect, it } from 'vitest';
import { createProvider } from '../../src/agent/client.js';
import { run } from '../../src/agent/loop.js';
import { ToolRegistry, type Tool } from '../../src/agent/tools.js';
import { DEFAULTS, type Settings } from '../../src/shared/settings.js';
import { startFakeServer, textReply, toolCallReply, type FakeServer, type Reply } from './fake-server.js';

const captureTool: Tool = {
  schema: {
    name: 'capture_near_cursor',
    description: 'Take a cropped screenshot centred on the cursor.',
    parameters: { type: 'object', properties: { reason: { type: 'string', description: 'why' } }, required: ['reason'] },
  },
  run: async () => ({ content: 'captured.', imageBase64: 'AAAA', imageMime: 'image/png', cursorAnchored: true }),
};

function registry(): ToolRegistry {
  const r = new ToolRegistry();
  r.register(captureTool);
  return r;
}

/**
 * The agent-loop cases every chat-completions provider must pass against a fake server. `settings`
 * points the provider at the server; `path` is where it is expected to post.
 */
export function providerLoopCases(
  name: string,
  opts: { settings: (url: string) => Settings; path: string; model: string; deps: (url: string) => NonNullable<Parameters<typeof createProvider>[1]> },
): void {
  let server: FakeServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  async function setup(script: Reply[], repeatLast = false) {
    server = await startFakeServer(script, { repeatLast });
    const provider = createProvider(opts.settings(server.url), opts.deps(server.url));
    return { provider, server };
  }

  describe(`${name} through the agent loop`, () => {
    it('streams text verbatim and sends the system prompt, model and tools in chat-completions form', async () => {
      const { provider, server } = await setup([textReply('h', 'i')]);
      const seen: string[] = [];
      const result = await run({
        provider,
        systemPrompt: 'be Navi',
        messages: [{ role: 'user', content: 'hello' }],
        registry: registry(),
        events: { onText: (d) => seen.push(d) },
      });

      expect(seen).toEqual(['h', 'i']);
      expect(result.text).toBe('hi');
      const req = server.requests[0]!;
      expect(req.path).toBe(opts.path);
      expect(req.body['model']).toBe(opts.model);
      expect(req.body['stream']).toBe(true);
      expect(req.body['messages']).toEqual([
        { role: 'system', content: 'be Navi' },
        { role: 'user', content: 'hello' },
      ]);
      expect(req.body['tools']).toEqual([
        {
          type: 'function',
          function: { name: 'capture_near_cursor', description: captureTool.schema.description, parameters: captureTool.schema.parameters },
        },
      ]);
    });

    it('round-trips a split tool call, its image and the cursor note beside it', async () => {
      const { provider, server } = await setup([
        toolCallReply('capture_near_cursor', ['{"rea', 'son":"what is', ' here"}'], 'call_abc'),
        textReply('a terminal'),
      ]);
      const result = await run({
        provider,
        systemPrompt: 'sys',
        anchoringNote: 'anchored',
        messages: [{ role: 'user', content: 'what is here?' }],
        registry: registry(),
      });

      expect(result.text).toBe('a terminal');
      expect(result.exhausted).toBe(false);
      expect(server.requests).toHaveLength(2);

      const second = server.requests[1]!.body['messages'] as Array<Record<string, any>>;
      // The system prompt does not change mid-turn (NAV-147); the note rides with the image.
      expect(second[0]).toEqual({ role: 'system', content: 'sys' });
      expect(second[2]).toMatchObject({
        role: 'assistant',
        tool_calls: [
          { id: 'call_abc', type: 'function', function: { name: 'capture_near_cursor', arguments: '{"reason":"what is here"}' } },
        ],
      });
      expect(second[3]).toEqual({ role: 'tool', tool_call_id: 'call_abc', content: 'DONE.\ncaptured.' });
      expect(second[4]?.['role']).toBe('user');
      expect(second[4]?.['content'][0]?.['text']).toMatch(/^anchored\n\nScreen capture from capture_near_cursor\./);
      expect(second[4]?.['content'][1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
      // The first request had no crop to explain.
      expect((server.requests[0]!.body['messages'] as Array<Record<string, any>>)[0]?.['content']).toBe('sys');
    });

    it('stops at maxIterations against a server that always calls a tool', async () => {
      const { provider, server } = await setup([toolCallReply('capture_near_cursor', ['{"reason":"again"}'])], true);
      const result = await run({
        provider,
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'x' }],
        registry: registry(),
        maxIterations: 2,
      });

      expect(result.exhausted).toBe(true);
      expect(server.requests).toHaveLength(2);
    });

    it('answers a non-streamed completion with the reply text', async () => {
      const { provider, server } = await setup([
        { raw: JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'kind' } }] }) },
      ]);
      const reply = await provider.complete({ system: 's', user: 'u', model: 'tiny', temperature: 0, maxTokens: 12 });

      expect(reply).toBe('kind');
      expect(server.requests[0]!.body).toMatchObject({ model: 'tiny', stream: false, temperature: 0, max_tokens: 12 });
    });
  });
}

export const baseSettings = (over: Partial<Settings>): Settings => ({ ...DEFAULTS, ...over });
