import { describe, expect, it } from 'vitest';
import { createProvider } from '../../src/agent/client.js';
import { baseSettings, providerLoopCases } from './shared-cases.js';
import { startFakeServer, textReply } from './fake-server.js';
import { run } from '../../src/agent/loop.js';
import { ToolRegistry } from '../../src/agent/tools.js';

providerLoopCases('the Ollama provider', {
  settings: (u) => baseSettings({ provider: 'ollama', ollamaBaseUrl: u, ollamaModel: 'llama3.2:3b' }),
  // The loop cases send an image, so the provider asks /api/show first; answer it as a vision
  // model without touching the fake server's scripted chat replies.
  deps: () => ({
    fetch: (async (input, init) =>
      String(input).endsWith('/api/show')
        ? new Response(JSON.stringify({ capabilities: ['completion', 'vision'] }))
        : fetch(input, init)) as typeof fetch,
  }),
  path: '/v1/chat/completions',
  model: 'llama3.2:3b',
});

describe('createProvider for Ollama', () => {
  it('is local, needs no key, and ignores a trailing slash on the base URL', async () => {
    const server = await startFakeServer([textReply('ok')]);
    try {
      const url = `${server.url}/`;
      const provider = createProvider(baseSettings({ provider: 'ollama', ollamaBaseUrl: url }));
      expect(provider).toMatchObject({ id: 'ollama', remote: false });

      await run({ provider, systemPrompt: 's', messages: [], registry: new ToolRegistry() });
      expect(server.requests[0]!.path).toBe('/v1/chat/completions');
    } finally {
      await server.close();
    }
  });
});

describe('Ollama acceptsImages', () => {
  const ask = async (reply: Parameters<typeof startFakeServer>[0][number]) => {
    const server = await startFakeServer([reply]);
    try {
      const provider = createProvider(baseSettings({ provider: 'ollama', ollamaBaseUrl: server.url, ollamaModel: 'llama3.2:3b' }));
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
